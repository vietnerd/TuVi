'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const { makeRouter, cleanBody } = require('./fengShuiProfiles');

function makeDb() {
  const store = new Map();
  function doc(path) {
    return {
      collection: name => col(`${path}/${name}`),
      get: async () => ({ exists:store.has(path), data:()=>store.get(path) }),
      set: async data => store.set(path, { ...data }),
      update: async data => store.set(path, { ...(store.get(path) || {}), ...data }),
    };
  }
  function col(path) {
    return {
      doc: id => doc(`${path}/${id}`),
      get: async () => ({ docs:[...store.entries()].filter(([key]) => key.startsWith(path + '/') && !key.slice(path.length + 1).includes('/')).map(([key,value]) => ({ id:key.slice(path.length + 1), data:()=>({ ...value }) })) }),
    };
  }
  return { collection:col, _store:store };
}

async function start(db) {
  const app = express(); app.use(express.json());
  app.use('/api', makeRouter({ db, opts:{ sessionAuth:(req,_res,next)=>{ req.auth={uid:'u1'}; next(); } } }));
  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  return {
    request:(method,path,body)=>new Promise((resolve,reject)=>{ const raw=body?JSON.stringify(body):''; const req=http.request({hostname:'127.0.0.1',port,path,method,headers:{'content-type':'application/json','content-length':Buffer.byteLength(raw)}},res=>{let out='';res.on('data',c=>out+=c);res.on('end',()=>resolve({status:res.statusCode,body:JSON.parse(out||'{}')}));});req.on('error',reject);if(raw)req.write(raw);req.end(); }),
    close:()=>new Promise(resolve=>server.close(resolve)),
  };
}

test('cleanBody accepts only house/land and strips unknown top-level fields', () => {
  assert.equal(cleanBody({ kind:'other' }), null);
  assert.deepEqual(cleanBody({ kind:'house', displayName:' Nhà A ', input:{heading:90}, result:{ok:true}, admin:true }), {
    kind:'house', displayName:'Nhà A', input:{heading:90}, result:{ok:true}, summary:{},
  });
});

test('create, list, get and update multiple Feng Shui profiles', async () => {
  const db=makeDb(); const api=await start(db);
  try {
    const house=await api.request('POST','/api/users/u1/feng-shui-profiles',{kind:'house',displayName:'Nhà Đông',input:{heading:90},result:{analysis:'a'}});
    const land=await api.request('POST','/api/users/u1/feng-shui-profiles',{kind:'land',displayName:'Đất 200m²',input:{heading:180},result:{reading:'b'}});
    assert.equal(house.status,200); assert.equal(land.status,200);
    const list=await api.request('GET','/api/users/u1/feng-shui-profiles');
    assert.equal(list.body.profiles.length,2);
    assert.equal(list.body.profiles[0].result,undefined,'listing must not return full saved analyses');
    const update=await api.request('PUT',`/api/users/u1/feng-shui-profiles/${house.body.profileId}`,{kind:'house',displayName:'Nhà Đông mới',input:{heading:95},result:{analysis:'new'}});
    assert.equal(update.status,200);
    const get=await api.request('GET',`/api/users/u1/feng-shui-profiles/${house.body.profileId}`);
    assert.equal(get.body.profile.displayName,'Nhà Đông mới');
    assert.equal(get.body.profile.result.analysis,'new');
  } finally { await api.close(); }
});

test('profile routes reject a different account uid', async () => {
  const api=await start(makeDb());
  try { const response=await api.request('GET','/api/users/u2/feng-shui-profiles'); assert.equal(response.status,403); }
  finally { await api.close(); }
});

test('profile creation enforces payload size limit and per-user profile count cap', async () => {
  const db = makeDb();
  const app = express(); app.use(express.json({ limit: '1mb' }));
  app.use('/api', makeRouter({
    db,
    opts: {
      sessionAuth: (req, _res, next) => { req.auth = { uid: 'u1' }; next(); },
      maxProfiles: 2,
      maxProfileBytes: 500,
    },
  }));
  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const request = (method, path, body) => new Promise((resolve, reject) => {
    const raw = JSON.stringify(body);
    const req = http.request({ hostname: '127.0.0.1', port, path, method, headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(raw) } }, res => {
      let out = ''; res.on('data', c => out += c); res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(out || '{}') }));
    });
    req.on('error', reject); req.write(raw); req.end();
  });
  try {
    const big = await request('POST', '/api/users/u1/feng-shui-profiles', { kind: 'house', result: { text: 'x'.repeat(600) } });
    assert.equal(big.status, 413);
    assert.equal(big.body.error, 'PROFILE_TOO_LARGE');

    assert.equal((await request('POST', '/api/users/u1/feng-shui-profiles', { kind: 'house' })).status, 200);
    assert.equal((await request('POST', '/api/users/u1/feng-shui-profiles', { kind: 'land' })).status, 200);
    const third = await request('POST', '/api/users/u1/feng-shui-profiles', { kind: 'house' });
    assert.equal(third.status, 409);
    assert.equal(third.body.error, 'PROFILE_LIMIT_REACHED');
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
