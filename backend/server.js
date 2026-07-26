require('dotenv').config();
const express = require('express');
const bodyParser = require('body-parser');
const path = require('path');
const crypto = require('crypto');
const cors = require('cors');
const admin = require('firebase-admin');
const Stripe = require('stripe');
const axios = require('axios');
const { generateTenMinuteReadingAudio } = require('./ttsService');
const { callDeepSeekAPI, callDeepSeekForCompatibility, callDeepSeekForQuestion } = require('./deepseekService');
const { makeRouter: makeFreeAnswerRouter }   = require('./routes/freeAnswer');
const { makeRouter: makePaidAnswerRouter }   = require('./routes/paidAnswer');
const { makeRouter: makePromoCheckoutRouter } = require('./routes/promoCheckout');
const { makeRouter: makeCheckoutRouter } = require('./routes/checkout');
const { makeRouter: makeBankQrCheckoutRouter } = require('./routes/bankQrCheckout');
const {
  makeRouter:          makeAuthSessionRouter,
  makeAuthSessionGate,
  parseAllowedOrigins,
} = require('./routes/authSession');
const { makeSessionAuthMiddleware } = require('./middleware/sessionAuth');
const { handleStripeEvent, handleZaloPayCallback, handleSePayCallback } = require('./services/webhookHandlers');
const { getAlmanacForDate } = require('./almanacService');
const { analyzeCompatibility } = require('./compatibilityService');
const { astro, util } = require('iztro');
const { analyzeLandGeometry } = require('./landGeometryService');
const { callDeepSeekLand, DIRECTION_MEANINGS } = require('./landDeepSeekService');
const { callDeepSeekHouse, headingToDirection, DIRECTION_INFO } = require('./housePhongThuService');

// Gemini AI (optional — for /explore/ per-palace readings)
let geminiAI = null;
try {
  if (process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY') {
    const { GoogleGenAI } = require('@google/genai');
    geminiAI = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  }
} catch (_) { /* @google/genai not installed — fallback only */ }

const app = express();

// ── Auth-session gate: origin enforcement and CORS preflight for /api/auth/session
// Must be registered before the cors() wrapper so the gate, not cors(), controls
// the response for this path. Firebase init is not yet available here; the gate
// needs no db dependency.
const ALLOWED_ORIGINS = parseAllowedOrigins(process.env.ALLOWED_ORIGINS);
app.use('/api/auth/session', makeAuthSessionGate(ALLOWED_ORIGINS));

// Global cors() wrapper: skip if the gate already handled CORS for this request.
// corsMiddleware is instantiated once, not per-request.
const corsMiddleware = cors();
app.use((req, res, next) => {
  if (req._authSessionCorsHandled) return next();
  return corsMiddleware(req, res, next);
});
app.use('/output', express.static(path.join(__dirname, 'public', 'output')));
app.use('/app', express.static(path.join(__dirname, '..', 'frontend', 'public')));
app.use('/admin', express.static(path.join(__dirname, '..', 'frontend', 'admin')));
const exploreDist = path.join(__dirname, '..', 'frontend', 'website', 'dist');
// Assets only — no automatic index or directory redirect (those cause 302 loops)
app.use('/explore', express.static(exploreDist, { index: false, redirect: false }));
// Explicit entry point
app.get('/explore', (_, res) => res.redirect(301, '/explore/'));
app.get('/explore/', (_, res) => res.sendFile(path.join(exploreDist, 'index.html')));
// SPA fallback — Express 5 wildcard syntax
app.get('/explore/{*path}', (_, res) => res.sendFile(path.join(exploreDist, 'index.html')));
app.use('/phongthuy', express.static(path.join(__dirname, '..', 'frontend', 'phongthuy')));
app.get('/phongthuy', (_, res) => res.redirect('/phongthuy/'));
app.use('/phongthuynha', express.static(path.join(__dirname, '..', 'frontend', 'phongthuynha')));
app.get('/phongthuynha', (_, res) => res.redirect('/phongthuynha/'));
app.get('/phongthuynha/', (_, res) => res.sendFile(path.join(__dirname, '..', 'frontend', 'phongthuynha', 'index.html')));

app.get('/', (_, res) => res.sendFile(path.join(__dirname, '..', 'frontend', 'landing', 'index.html')));
app.get('/app', (_, res) => res.redirect('/app/'));

if (admin.apps.length === 0) {
  // K_SERVICE is auto-set by Cloud Run — use ADC (no JSON needed)
  // Locally: use service account JSON file
  const credential = process.env.K_SERVICE
    ? admin.credential.applicationDefault()
    : admin.credential.cert(require('../tu-vi-phong-thuy-ee994-firebase-adminsdk-fbsvc-5a075044db.json'));
  admin.initializeApp({ credential, storageBucket: process.env.FIREBASE_STORAGE_BUCKET });
}
const db = admin.firestore();
const stripe = process.env.STRIPE_SECRET_KEY ? new Stripe(process.env.STRIPE_SECRET_KEY) : null;
const sessionAuth = makeSessionAuthMiddleware(db);

app.post('/api/webhooks/stripe', bodyParser.raw({ type: 'application/json' }), async (req, res) => {
  try {
    if (!stripe) return res.status(503).send('Stripe not configured');
    const sig = req.headers['stripe-signature'];
    const event = stripe.webhooks.constructEvent(req.body, sig, process.env.STRIPE_WEBHOOK_SECRET);
    if (event.type === 'checkout.session.completed') {
      const session = event.data.object;
      const { handled } = await handleStripeEvent(db, event);
      if (!handled) {
        executeMysticOrchestrator(session.client_reference_id, 'stripe', session.id, (session.amount_total || 0) / 100);
      }
    }
    res.json({ received: true });
  } catch (err) {
    res.status(400).send(`Webhook Error: ${err.message}`);
  }
});

app.use(bodyParser.json({ limit: '10mb' }));

app.post('/api/webhooks/zalopay', async (req, res) => {
  const result = {};
  try {
    const mac = crypto.createHmac('sha256', process.env.ZALOPAY_MAC_KEY || '').update(req.body.data).digest('hex');
    if (req.body.mac !== mac) return res.json({ return_code: -1, return_message: 'mac not match' });
    const dataJson = JSON.parse(req.body.data);
    const { handled } = await handleZaloPayCallback(db, dataJson);
    if (!handled) {
      const embedData = JSON.parse(dataJson.embed_data || '{}');
      executeMysticOrchestrator(embedData.userId, 'zalopay', dataJson.app_trans_id, dataJson.amount);
    }
    return res.json({ return_code: 1, return_message: 'success' });
  } catch (err) {
    result.return_code = 2; result.return_message = err.message; return res.json(result);
  }
});

app.post('/api/webhooks/sepay', async (req, res) => {
  try {
    const authHeader = req.headers.authorization || '';
    const expected = `Apikey ${process.env.SEPAY_API_KEY || ''}`;
    if (!process.env.SEPAY_API_KEY || authHeader !== expected) {
      return res.status(401).json({ success: false });
    }
    await handleSePayCallback(db, req.body);
    return res.json({ success: true });
  } catch (err) {
    console.error('[webhooks/sepay]', err);
    return res.status(500).json({ success: false });
  }
});

app.post('/api/janova/face-read', async (req, res) => {
  try {
    const { imageBase64 } = req.body;
    if (!imageBase64) return res.status(400).json({ error: 'imageBase64 required' });

    if (!process.env.JANOVA_API_URL) {
      return res.json({
        janovaRawOutput: {
          mui: 'mui_to_noat_quyen_quy',
          tai: 'tai_dai_day_phuc_hau',
          tran: 'tran_cao_rong_thong_minh',
          mat: 'mat_phung_tu_tuong_thanh_cao',
          cam: 'xuong_cam_vuong_kien_nhan_ben_chi',
          xuong_gò_ma: 'cao_ro_quyen_luc_lanh_dao'
        },
        faceVector: [0.12, -0.09, 0.77, 0.43, -0.21],
        mock: true
      });
    }

    const r = await axios.post(process.env.JANOVA_API_URL, { imageBase64 }, {
      headers: { Authorization: `Bearer ${process.env.JANOVA_API_KEY || ''}` }, timeout: 30000
    });
    return res.json(r.data);
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
});

app.post('/api/users/:userId/profile', sessionAuth, async (req, res) => {
  const { userId } = req.params;
  if (req.auth.uid !== userId) {
    return res.status(403).json({ error: 'FORBIDDEN' });
  }
  const userRef = db.collection('users').doc(userId);
  const profileRef = userRef.collection('profiles').doc('current');
  const now = new Date().toISOString();

  await userRef.set({ uid: userId, accountType: req.body.accountType || 'anonymous', authProvider: req.body.authProvider || 'anonymous', paymentStatus: 'unpaid', currentTier: 'free', updatedAt: now, createdAt: now }, { merge: true });
  await profileRef.set(req.body, { merge: true });
  res.json({ ok: true });
});

app.get('/api/users/:userId/latest-reading', async (req, res) => {
  const snap = await db.collection('users').doc(req.params.userId).collection('readings').orderBy('generatedAt', 'desc').limit(1).get();
  if (snap.empty) return res.status(404).json({ error: 'No reading found' });
  res.json(snap.docs[0].data());
});

async function executeMysticOrchestrator(userId, gateway, transactionId, amount) {
  try {
    const userRef = db.collection('users').doc(userId);
    const profileRef = userRef.collection('profiles').doc('current');
    const txnRef = userRef.collection('transactions').doc(transactionId);
    const profileSnap = await profileRef.get();
    if (!profileSnap.exists) throw new Error('Profile not found');
    const userData = profileSnap.data();

    await db.runTransaction(async (t) => {
      t.set(userRef, { paymentStatus: 'paid', currentTier: 'premium_v1', updatedAt: new Date().toISOString() }, { merge: true });
      t.set(txnRef, { transactionId, gateway, amount, status: 'success', createdAt: new Date().toISOString(), completedAt: new Date().toISOString() }, { merge: true });
    });

    const reading = await callDeepSeekAPI(userData);
    const audioUrl = await generateTenMinuteReadingAudio(reading.fullTextReading || reading.summary1Min || '', userId);

    await userRef.collection('readings').add({ generatedAt: new Date().toISOString(), modelUsed: 'deepseek-v4-pro', audioDurationSeconds: audioUrl ? 600 : 0, pdfExportUrl: null, ttsSummaryUrl: audioUrl, readingData: reading });
  } catch (error) {
    console.error('Pipeline failure', error);
  }
}

// ==========================================
// 🌟 API TỬ VI ĐẨU SỐ (Sử dụng iztro v2)
// ==========================================
app.get('/api/astro/ziwei', (req, res) => {
    try {
        const { birthday, birthHour, gender } = req.query;

        if (!birthday || birthHour === undefined || !gender) {
            return res.status(400).json({
                success: false,
                message: 'Thiếu tham số. Yêu cầu: birthday (YYYY-MM-DD), birthHour (0-23), gender (male/female)'
            });
        }

        const hour = parseInt(birthHour);
        if (isNaN(hour) || hour < 0 || hour > 23) {
            return res.status(400).json({ success: false, message: 'birthHour phải là số từ 0 đến 23' });
        }

        // iztro dùng timeIndex (0-12 theo 时辰), không phải giờ dương lịch (0-23)
        const timeIndex = util.timeToIndex(hour);
        const astrolabe = astro.bySolar(birthday, timeIndex, gender);

        const menhPalace = astrolabe.palaces.find(p => p.name === '命宫') || null;
        const thanPalace = astrolabe.palaces.find(p => p.isBodyPalace) || null;

        res.json({
            success: true,
            data: {
                rawAstrolabe: JSON.parse(JSON.stringify(astrolabe)),
                summary: {
                    soul: astrolabe.soul,
                    fiveElementsClass: astrolabe.fiveElementsClass,
                    menh: menhPalace ? JSON.parse(JSON.stringify(menhPalace)) : null,
                    than: thanPalace ? JSON.parse(JSON.stringify(thanPalace)) : null
                }
            }
        });
    } catch (error) {
        console.error('❌ Ziwei API Error:', error);
        res.status(400).json({ success: false, message: 'Lỗi lập lá số: ' + error.message });
    }
});

// Bypass payment — test DeepSeek trực tiếp
app.post('/api/reading/generate', async (req, res) => {
  try {
    const reading = await callDeepSeekAPI(req.body);
    res.json({ success: true, reading });
  } catch (error) {
    console.error('❌ Reading generate error:', error.message);
    res.status(500).json({ success: false, message: error.message });
  }
});

// TTS: generate audio file từ text
app.post('/api/reading/tts', async (req, res) => {
  try {
    const { text, userId: uid } = req.body || {};
    if (!text) return res.status(400).json({ success: false, message: 'text required' });
    const audioUrl = await generateTenMinuteReadingAudio(text, uid || 'anon_' + Date.now());
    res.json({ success: true, audioUrl });
  } catch (error) {
    console.error('❌ TTS error:', error.message);
    res.status(500).json({ success: false, message: error.message });
  }
});

// Stripe: tao checkout session
app.post('/api/payment/stripe/checkout', async (req, res) => {
  try {
    if (!stripe) return res.status(503).json({ success: false, message: 'Stripe chua duoc cau hinh (thieu STRIPE_SECRET_KEY)' });
    const { userId: uid } = req.body;
    const origin = req.headers.origin || 'https://tuviai.net';
    const session = await stripe.checkout.sessions.create({
      payment_method_types: ['card'],
      line_items: [{
        price_data: {
          currency: 'usd',
          product_data: { name: 'Luan Giai Van Menh Toan Dien', description: 'Tu Vi Dau So + Chi Tay + Coi Tuong (AI)' },
          unit_amount: 999
        },
        quantity: 1
      }],
      mode: 'payment',
      client_reference_id: uid,
      success_url: `${origin}/app?payment=success`,
      cancel_url: `${origin}/app`
    });
    res.json({ success: true, url: session.url });
  } catch (error) {
    console.error('❌ Stripe error:', error.message);
    res.status(500).json({ success: false, message: error.message });
  }
});

// ZaloPay: tao order
app.post('/api/payment/zalopay/order', async (req, res) => {
  const appId = process.env.ZALOPAY_APP_ID;
  const key1 = process.env.ZALOPAY_KEY1;
  if (!appId || !key1) {
    return res.status(503).json({ success: false, message: 'ZaloPay chua duoc cau hinh (thieu ZALOPAY_APP_ID, ZALOPAY_KEY1)' });
  }
  try {
    const { userId: uid } = req.body;
    const appTransId = `${new Date().toISOString().slice(0,10).replace(/-/g,'')}_${Date.now()}`;
    const embedData = JSON.stringify({ userId: uid });
    const items = JSON.stringify([{ itemid: 'reading_premium', itemname: 'Luan Giai Van Menh', itemprice: 99000, itemquantity: 1 }]);
    const amount = 99000;
    const appTime = Date.now();
    const rawMac = `${appId}|${appTransId}|${uid}|${amount}|${appTime}|${embedData}|${items}`;
    const mac = crypto.createHmac('sha256', key1).update(rawMac).digest('hex');
    const r = await axios.post('https://sb-openapi.zalopay.vn/v2/create', {
      app_id: appId, app_user: uid, app_time: appTime, app_trans_id: appTransId,
      amount, item: items, embed_data: embedData,
      description: 'Luan Giai Van Menh Toan Dien — Janova', bank_code: '', mac
    });
    res.json({ success: r.data.return_code === 1, orderUrl: r.data.order_url, message: r.data.return_message });
  } catch (error) {
    console.error('❌ ZaloPay error:', error.message);
    res.status(500).json({ success: false, message: error.message });
  }
});

// Lightweight code validator for website (no orchestration — client calls reading API directly)
app.post('/api/payment/check-code', (req, res) => {
  const { offerCode } = req.body || {};
  if (!offerCode) return res.status(400).json({ valid: false });
  const VALID = new Set(['010100', '101000', 'NOPAY9']);
  res.json({ valid: VALID.has(offerCode.trim().toUpperCase()) });
});

// Offer code: bypass payment for internal use
app.post('/api/payment/redeem-code', async (req, res) => {
  const { userId, offerCode } = req.body || {};
  if (!userId || !offerCode) return res.status(400).json({ success: false, message: 'Thiếu thông tin' });

  const VALID_CODES = new Set(['010100', '101000', 'NOPAY9']);
  if (!VALID_CODES.has(offerCode.trim().toUpperCase())) {
    return res.json({ success: false, message: 'Mã không hợp lệ hoặc đã hết hạn' });
  }

  try {
    const profileSnap = await db.collection('users').doc(userId).collection('profiles').doc('current').get();
    if (!profileSnap.exists) {
      return res.json({ success: false, message: 'Chưa có dữ liệu người dùng. Vui lòng hoàn tất xem lá số trước.' });
    }
    const txnId = 'code_' + offerCode.trim() + '_' + Date.now();
    executeMysticOrchestrator(userId, 'offer_code', txnId, 0);
    return res.json({ success: true, message: 'Mã hợp lệ! Đang chuẩn bị luận giải...' });
  } catch (e) {
    return res.status(500).json({ success: false, message: e.message });
  }
});

// Almanac: ngày giờ tốt xấu
app.get('/api/almanac/date', (req, res) => {
  try {
    const date = req.query.date || new Date().toISOString().slice(0, 10);
    const data = getAlmanacForDate(date);
    res.json({ success: true, data });
  } catch (e) {
    res.status(500).json({ success: false, message: e.message });
  }
});

// Sánh đôi hôn nhân
app.post('/api/compatibility/analyze', async (req, res) => {
  try {
    const { person1, person2 } = req.body;

    function canhToHour(i) { return i === 0 ? 23 : i * 2 - 1; }
    function padZ(n) { return String(n).padStart(2, '0'); }

    const buildZiwei = (p) => {
      const birthday = `${p.date.y}-${padZ(p.date.m)}-${padZ(p.date.d)}`;
      const hour = canhToHour(p.hour);
      const timeIndex = util.timeToIndex(hour);
      const astrolabe = astro.bySolar(birthday, timeIndex, p.gender);
      const raw = JSON.parse(JSON.stringify(astrolabe));
      return {
        birthday,
        rawAstrolabe: raw,
        summary: {
          soul: astrolabe.soul,
          fiveElementsClass: astrolabe.fiveElementsClass,
          menh: JSON.parse(JSON.stringify(astrolabe.palaces.find(pl => pl.name === '命宫') || null)),
        },
      };
    };

    const [ziwei1, ziwei2] = await Promise.all([
      Promise.resolve(buildZiwei(person1)),
      Promise.resolve(buildZiwei(person2)),
    ]);

    const compatResult = analyzeCompatibility(
      { birthday: ziwei1.birthday, gender: person1.gender },
      { birthday: ziwei2.birthday, gender: person2.gender }
    );

    const aiReading = await callDeepSeekForCompatibility(compatResult, ziwei1, ziwei2);

    res.json({ success: true, data: { ...compatResult, aiReading, ziwei1, ziwei2 } });
  } catch (e) {
    console.error('❌ Compatibility error:', e.message);
    res.status(500).json({ success: false, message: e.message });
  }
});

// ==========================================
// 🔮 GEMINI API — per-palace readings for /explore/
// ==========================================
app.post('/api/readings', async (req, res) => {
  const { cungName, stars, inputData, tone } = req.body;
  if (!cungName) return res.status(400).json({ error: 'Tên cung không được để trống' });
  const { name, gender, birthDate, birthTime } = inputData || {};

  const getFallback = () => {
    const toneSuffix = tone === 'logical' ? ' [Khoa Học & Đời Thường]' : ' [Cổ Phong Huyền Học]';
    const cungMap = { 'Mệnh':'Cung Mệnh cốt tủy quyết định thần thái, bản lĩnh gốc và tổng quan thăng trầm đời người.', 'Quan Lộc':'Cung Quan Lộc soi sáng công danh sự nghiệp, đường quyền thế và sứ mệnh gánh vác việc lớn.', 'Tài Bạch':'Cung Tài Bạch chi phối lộc tài, phương thức kiếm tiền và thói quen thụ hưởng của chân mệnh.', 'Phu Thê':'Cung Phu Thê hé lộ dung nhan, phẩm hạnh đối tác trăm năm song hành kiến tạo hạnh phúc gia đình.', 'Phúc Đức':'Cung Phúc Đức phản ánh cội nguồn nghiệp quả, phúc phận tâm linh và dòng chảy gia đạo tổ tiên.' };
    const starMap = { 'Tử Vi':'Đế tinh Tử Vi tối tôn tối quý tọa cung đem đến phong thái ung dung tự tại.', 'Thiên Phủ':'Chủ tinh Thiên Phủ mang lại phúc điền giàu sang ổn định.', 'Vũ Khúc':'Kinh tài tinh Vũ Khúc chủ về tài lộc hanh thông thực phẩm đầy đủ.', 'Thái Dương':'Cực tinh Thái Dương bộc phát chí hướng quang minh lỗi lạc.', 'Thiên Cơ':'Mưu tinh Thiên Cơ tượng trưng cho trí năng tuyệt đỉnh.' };
    const parsedStars = Array.isArray(stars) ? stars : [];
    const mainStars = parsedStars.filter(s => starMap[s]);
    const secStars = parsedStars.filter(s => !starMap[s]);
    const intro = cungMap[cungName] || `Cung ${cungName} phản ánh thế đứng ngôi sao chiếu mệnh của bạn tại thiên bàn.`;
    const body = mainStars.length > 0 ? mainStars.map(s => starMap[s]).join(' ') : 'Đây là cung Vô Chính Diệu linh hoạt hấp thụ tinh chất từ các phương tam hợp chiếu.';
    const traits = mainStars.concat(secStars).slice(0, 3);
    while (traits.length < 3) traits.push('Bản lĩnh thiên địa', 'Vũ trụ an lành', 'Kiến tạo mệnh số');
    return { summary: `${cungName} hỷ xả cát tường, hanh thông tấn tài.${toneSuffix}`, traits, analysis: `${intro}\n\n${body}`, advice: tone === 'spiritual' ? 'Hãy giữ tâm thái nhã nhặn, lấy tĩnh chế động và chú trọng bồi dưỡng các mối quan hệ hỗ trợ trung thành.' : 'Hãy xây dựng kế hoạch kỷ luật chi tiết, phối hợp đồng đội đáng tin cậy và nắm lấy quyền chủ động.' };
  };

  if (!geminiAI) return res.json(getFallback());

  const toneText = tone === 'logical' ? 'khoa học, logic, khách quan, định hướng hành động thực tiễn' : 'huyền bí, tâm linh cổ học, sâu sắc, ngữ khí cổ phong tinh tế';
  const promptText = `Hãy luận giải cung số trong khoa học Tử Vi cổ học dựa trên thông tin sau:\n- Họ và tên: ${name || 'Nặc danh'}\n- Giới tính: ${gender === 'male' ? 'Nam' : 'Nữ'}\n- Ngày sinh: ${birthDate || 'Chưa cung cấp'}\n- Giờ sinh: ${birthTime || 'Chưa cung cấp'}\nCung cần luận giải: Cung ${cungName}.\nCác sao: ${Array.isArray(stars) && stars.length ? stars.join(', ') : 'Cơ Bản'}.\nGiọng điệu: ${toneText}.`;

  try {
    const resp = await geminiAI.models.generateContent({
      model: 'gemini-2.0-flash',
      contents: promptText,
      config: { systemInstruction: 'Bạn là bậc thầy Tử Vi cổ học lỗi lạc. Trả về JSON duy nhất với các field: summary (string), traits (array of 3 strings), analysis (string), advice (string). Không thêm bất kỳ text nào ngoài JSON.', responseMimeType: 'application/json' }
    });
    const clean = (resp.text || '').replace(/```json|```/g, '').trim();
    return res.json(JSON.parse(clean));
  } catch (_) {
    return res.json(getFallback());
  }
});

app.post('/api/transit', async (req, res) => {
  const { inputData, currentDate } = req.body;
  const { name, gender, birthDate, birthTime } = inputData || {};
  const todayStr = currentDate || new Date().toISOString().split('T')[0];

  const getFallback = () => {
    const dateNum = todayStr.split('-').reduce((a, v) => a + (parseInt(v) || 0), 0);
    const nameSum = (name || 'Thành Nhân').split('').reduce((a, c) => a + c.charCodeAt(0), 0);
    const seed = (dateNum + nameSum) % 100;
    const energies = [{ theme:'Thái Dương Minh Chiếu', rate:88, heading:'Hào quang cát tường, hanh thông thế sự' },{ theme:'Thái Âm Tịnh Tâm', rate:82, heading:'Trực giác nhạy bén, thiên hướng nội tâm' },{ theme:'Thiên Đồng Hiếu Hỷ', rate:92, heading:'Gặp gỡ quý nhân, hỷ xả bình an' },{ theme:'Vũ Khúc Kinh Tài', rate:85, heading:'Cơ duyên tiền tài, quyết sách thiết thực' },{ theme:'Thiên Lương Hộ Thể', rate:90, heading:'Phúc tinh che chở, tai ách hóa giải' },{ theme:'Thất Sát Kiên Trinh', rate:65, heading:'Chấn chỉnh kỷ luật, vượt qua ách tắc' }];
    const e = energies[seed % energies.length];
    const hours = [['07:00-09:00 (Thìn)','11:00-13:00 (Ngọ)','17:00-19:00 (Dậu)'],['05:00-07:00 (Mão)','13:00-15:00 (Mùi)','21:00-23:00 (Hợi)'],['09:00-11:00 (Tỵ)','15:00-17:00 (Thân)','19:00-21:00 (Tuất)']];
    return { transitEnergy:e.theme, energyRating:e.rate, transitHeading:e.heading, transitBody:`Dưới sự vận động của ${e.theme}, hôm nay mang đến nguồn năng lượng dồi dào cho ${name || 'Mệnh chủ'}. Hãy tận dụng chu kỳ cát địa này.`, auspiciousHours:hours[seed % hours.length], celestialAdvice:'Hãy giữ tâm thái nhã nhặn, lấy tĩnh chế động và chú trọng bồi dưỡng các mối quan hệ hỗ trợ.' };
  };

  if (!geminiAI) return res.json(getFallback());

  try {
    const promptText = `Lập bản lưu nhật (Daily Transit) cho: ${name || 'Nặc danh'}, ${gender === 'male' ? 'Nam' : 'Nữ'}, sinh ${birthDate}, giờ ${birthTime}. Ngày dự báo: ${todayStr}. Trả về JSON với: transitEnergy (string), energyRating (số 1-100), transitHeading (string), transitBody (string ~100-150 chữ), auspiciousHours (array 3 string), celestialAdvice (string).`;
    const resp = await geminiAI.models.generateContent({
      model: 'gemini-2.0-flash',
      contents: promptText,
      config: { systemInstruction: 'Bạn là nhà chiêm tinh Tử Vi cao cấp. Trả về JSON chuẩn xác không kèm text thừa.', responseMimeType: 'application/json' }
    });
    const clean = (resp.text || '').replace(/```json|```/g, '').trim();
    return res.json(JSON.parse(clean));
  } catch (_) {
    return res.json(getFallback());
  }
});

// ==========================================
// 🏔 PHONG THỦY ĐẤT ĐAI — Loan Đầu Hình Thế
// ==========================================

// Step 1: Geometry analysis — instant, no API cost
app.post('/api/land/geometry', (req, res) => {
  try {
    const { polygon, heading, elevationGrid, hasShaChi, nearbyFeatures, surveyAnswers } = req.body;
    if (!polygon || polygon.length < 3) return res.status(400).json({ success: false, message: 'Cần ít nhất 3 điểm GPS cho polygon' });
    if (heading === undefined) return res.status(400).json({ success: false, message: 'Thiếu heading (hướng mặt tiền)' });

    const result = analyzeLandGeometry({ polygon, heading, elevationGrid, hasShaChi, nearbyFeatures, surveyAnswers });

    // Tính tên hướng
    const directions = ['BẮC','ĐÔNG BẮC','ĐÔNG','ĐÔNG NAM','NAM','TÂY NAM','TÂY','TÂY BẮC'];
    const directionName = directions[Math.round(((heading % 360) + 360) % 360 / 45) % 8];

    res.json({ success: true, data: { ...result, directionName, directionInfo: DIRECTION_MEANINGS[directionName] } });
  } catch (e) {
    console.error('❌ Land geometry error:', e.message);
    res.status(500).json({ success: false, message: e.message });
  }
});

// Step 2: Full DeepSeek land analysis (paid)
app.post('/api/land/analyze', async (req, res) => {
  try {
    const { polygon, heading, elevationGrid, hasShaChi, nearbyFeatures, surveyAnswers, ownerInfo } = req.body;
    if (!polygon || polygon.length < 3) return res.status(400).json({ success: false, message: 'Cần ít nhất 3 điểm GPS cho polygon' });
    if (heading === undefined) return res.status(400).json({ success: false, message: 'Thiếu heading' });

    const directions = ['BẮC','ĐÔNG BẮC','ĐÔNG','ĐÔNG NAM','NAM','TÂY NAM','TÂY','TÂY BẮC'];
    const directionName = directions[Math.round(((heading % 360) + 360) % 360 / 45) % 8];

    const geometry = analyzeLandGeometry({ polygon, heading, elevationGrid, hasShaChi, nearbyFeatures, surveyAnswers });

    const reading = await callDeepSeekLand({
      heading, directionName,
      geometry: geometry.geometry,
      elevationPatterns: geometry.elevationPatterns,
      shaChiFactors: geometry.shaChiFactors,
      surveyAnswers: surveyAnswers || {},
      ownerInfo: ownerInfo || {},
      score: geometry.score,
      grade: geometry.grade,
      gradeLabel: geometry.gradeLabel,
      rawScores: geometry.rawScores,
    });

    res.json({
      success: true,
      data: {
        geometry,
        directionName,
        directionInfo: DIRECTION_MEANINGS[directionName],
        reading,
      },
    });
  } catch (e) {
    console.error('❌ Land analyze error:', e.message);
    res.status(500).json({ success: false, message: e.message });
  }
});

// House feng shui analysis
app.post('/api/house/analyze', async (req, res) => {
  try {
    const { heading, buildingType, floors, staircasePosition, ownerBirthYear, ownerGender, purpose } = req.body;
    if (heading === undefined) return res.status(400).json({ success: false, message: 'Thiếu heading' });
    if (!buildingType) return res.status(400).json({ success: false, message: 'Thiếu buildingType' });

    const dirName = headingToDirection(heading);
    const dirInfo = DIRECTION_INFO[dirName];

    const analysis = await callDeepSeekHouse({ heading, buildingType, floors, staircasePosition, ownerBirthYear, ownerGender, purpose });

    res.json({ success: true, analysis, dirInfo: { ...dirInfo, trachName: dirInfo?.trigram?.replace(/\s*☵|☶|☳|☴|☲|☷|☱|☰/,'').trim() + ' Trạch', trigram: dirInfo?.trigram } });
  } catch (e) {
    console.error('❌ House analyze error:', e.message);
    res.status(500).json({ success: false, message: e.message });
  }
});

app.use('/api', makeAuthSessionRouter({ db, firebaseAuth: admin.auth() }));
app.use('/api', makeFreeAnswerRouter({ db, firebaseAuth: admin.auth(), callDeepSeekForQuestion }));
app.use('/api', makePaidAnswerRouter({ db, firebaseAuth: admin.auth(), callDeepSeekForQuestion }));
app.use('/api', makePromoCheckoutRouter({ db, firebaseAuth: admin.auth() }));
app.use('/api', makeCheckoutRouter({ db, firebaseAuth: admin.auth(), stripe }));
app.use('/api', makeBankQrCheckoutRouter({ db }));

const port = process.env.PORT || 3000;
app.listen(port, () => console.log(`Server listening on ${port}`));
