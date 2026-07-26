const ZODIAC_VI = ['Tý','Sửu','Dần','Mão','Thìn','Tỵ','Ngọ','Mùi','Thân','Dậu','Tuất','Hợi'];
const ZODIAC_ANIMAL = ['Chuột','Trâu','Hổ','Thỏ','Rồng','Rắn','Ngựa','Dê','Khỉ','Gà','Chó','Lợn'];
const STEM_ELEMENT = ['Mộc','Mộc','Hỏa','Hỏa','Thổ','Thổ','Kim','Kim','Thủy','Thủy'];

// (year - 4) mod 12, mod 10
function yearToZodiacIdx(year) { return ((year - 4) % 12 + 12) % 12; }
function yearToStemIdx(year)   { return ((year - 4) % 10 + 10) % 10; }

// Zodiac compatibility pairs/groups
const TAM_HOP   = [[0,4,8],[1,5,9],[2,6,10],[3,7,11]];
const LUC_HOP   = [[0,1],[2,11],[3,10],[4,9],[5,8],[6,7]];
const LUC_XUNG  = [[0,6],[1,7],[2,8],[3,9],[4,10],[5,11]];
const TU_HANH_XUNG = [[0,3,6,9],[1,4,7,10],[2,5,8,11]];

const TAM_HOP_ELEMENTS = {
  '0,4,8': 'Thủy', '1,5,9': 'Kim', '2,6,10': 'Hỏa', '3,7,11': 'Mộc',
};

function getZodiacRelation(z1, z2) {
  for (const g of TAM_HOP) {
    if (g.includes(z1) && g.includes(z2)) {
      const key = g.join(',');
      return { type:'tam_hop', score:5, label:'Tam Hợp 三合',
        desc:`Tuổi ${ZODIAC_VI[z1]} và ${ZODIAC_VI[z2]} thuộc cùng cục ${TAM_HOP_ELEMENTS[key] || ''} — tam hợp cục, đây là cặp hôn nhân tốt nhất trong Tử Vi. Hai người bổ sung hoàn hảo cho nhau, cuộc sống gia đình bền vững, con cái hiếu thuận.` };
    }
  }
  for (const p of LUC_HOP) {
    if ((p[0]===z1&&p[1]===z2)||(p[0]===z2&&p[1]===z1))
      return { type:'luc_hop', score:4, label:'Lục Hợp 六合',
        desc:`Tuổi ${ZODIAC_VI[z1]} và ${ZODIAC_VI[z2]} lục hợp — thiên duyên tương hỗ, dễ đồng cảm và thấu hiểu nhau. Cuộc sống hôn nhân êm ấm, tài lộc cùng nhau phát triển.` };
  }
  for (const g of TU_HANH_XUNG) {
    if (g.includes(z1) && g.includes(z2))
      return { type:'tu_hanh_xung', score:1, label:'Tứ Hành Xung 四行冲',
        desc:`Tuổi ${ZODIAC_VI[z1]} và ${ZODIAC_VI[z2]} tứ hành xung — xung đột mạnh nhất trong 12 con giáp. Hai người dễ va chạm về quan điểm, phong cách sống. Nếu yêu thương thật sự, cần học cách nhường nhịn và tôn trọng sự khác biệt.` };
  }
  for (const p of LUC_XUNG) {
    if ((p[0]===z1&&p[1]===z2)||(p[0]===z2&&p[1]===z1))
      return { type:'luc_xung', score:2, label:'Lục Xung 六冲',
        desc:`Tuổi ${ZODIAC_VI[z1]} và ${ZODIAC_VI[z2]} lục xung — hay tranh luận và bất đồng. Tuy nhiên xung không phải không thể kết hôn — nếu ngũ hành bổ trợ và bản thân trưởng thành, vẫn có thể xây dựng gia đình hạnh phúc.` };
  }
  return { type:'binh_thuong', score:3, label:'Bình Thường',
    desc:`Tuổi ${ZODIAC_VI[z1]} và ${ZODIAC_VI[z2]} không xung không hợp — duyên phận trung bình. Tình cảm cần được vun đắp bằng sự quan tâm và nỗ lực của cả hai.` };
}

function getElementRelation(e1, e2) {
  const SINH = { 'Mộc':'Hỏa','Hỏa':'Thổ','Thổ':'Kim','Kim':'Thủy','Thủy':'Mộc' };
  const KHAC = { 'Mộc':'Thổ','Thổ':'Thủy','Thủy':'Hỏa','Hỏa':'Kim','Kim':'Mộc' };
  if (e1 === e2)
    return { type:'dong_khi', score:0.5, label:'Đồng Khí',
      desc:`Cùng mệnh ${e1} — tính cách và tư duy tương đồng. Dễ đồng cảm nhưng cần tránh cùng thiếu sót.` };
  if (SINH[e1]===e2||SINH[e2]===e1)
    return { type:'tuong_sinh', score:1, label:'Tương Sinh',
      desc:`${e1} và ${e2} tương sinh — ngũ hành bổ trợ nhau. Người này giúp người kia phát triển, gia đạo thuận hòa.` };
  if (KHAC[e1]===e2||KHAC[e2]===e1)
    return { type:'tuong_khac', score:-1, label:'Tương Khắc',
      desc:`${e1} và ${e2} tương khắc — dễ xung đột về quan điểm và cách xử lý vấn đề. Cần học cách dung hòa và bổ trợ thay vì cạnh tranh.` };
  return { type:'binh_hoa', score:0, label:'Bình Hòa',
    desc:`${e1} và ${e2} không tương sinh cũng không tương khắc — trung lập, tình cảm phụ thuộc vào sự nỗ lực của hai người.` };
}

function getAgeNote(y1, y2, g1, g2) {
  const diff = y1 - y2; // positive = person1 older
  const maleYear = g1 === 'male' ? y1 : y2;
  const femaleYear = g1 === 'female' ? y1 : y2;
  const husbandOlder = maleYear < femaleYear;
  const ageDiff = Math.abs(diff);
  if (ageDiff === 0) return 'Đồng tuổi — dễ đồng cảm, cần học cách nhường nhau trong quyết định.';
  const who = husbandOlder ? 'Chồng' : 'Vợ';
  const them = husboldOlder => husboldOlder ? 'chồng' : 'vợ';
  if (ageDiff <= 3) return `${who} lớn hơn ${ageDiff} tuổi — khoảng cách vừa phải, dễ hiểu nhau và cùng thế hệ.`;
  if (ageDiff <= 6) return `${who} lớn hơn ${ageDiff} tuổi — người lớn tuổi có kinh nghiệm dẫn dắt, người nhỏ hơn mang lại năng lượng mới.`;
  return `${who} lớn hơn ${ageDiff} tuổi — khoảng cách thế hệ lớn, cần thấu hiểu nhau về quan điểm và kỳ vọng cuộc sống.`;
}

function getOverallLevel(totalScore) {
  if (totalScore >= 5.5) return { level:'excellent', label:'Rất Hợp Duyên', color:'#8c1d1d', stars:5 };
  if (totalScore >= 4)   return { level:'good',      label:'Khá Hợp',      color:'#5a7c1d', stars:4 };
  if (totalScore >= 2.5) return { level:'neutral',   label:'Duyên Trung Bình', color:'#836a4c', stars:3 };
  return                        { level:'caution',   label:'Cần Lưu Ý',    color:'#7c4a1d', stars:2 };
}

function analyzeCompatibility(person1, person2) {
  const y1 = parseInt(person1.birthday?.slice(0,4) || 1990);
  const y2 = parseInt(person2.birthday?.slice(0,4) || 1990);

  const z1 = yearToZodiacIdx(y1);
  const z2 = yearToZodiacIdx(y2);
  const s1 = yearToStemIdx(y1);
  const s2 = yearToStemIdx(y2);

  const zodiacRel  = getZodiacRelation(z1, z2);
  const elementRel = getElementRelation(STEM_ELEMENT[s1], STEM_ELEMENT[s2]);
  const totalScore = zodiacRel.score + elementRel.score;
  const overall    = getOverallLevel(totalScore);

  const ageDiff = Math.abs(y1 - y2);
  const husbandOlder = (person1.gender === 'male' ? y1 : y2) <= (person1.gender === 'female' ? y1 : y2);
  const ageDiffYears = ageDiff;
  let ageNote;
  if (ageDiff === 0) ageNote = 'Đồng tuổi — dễ đồng cảm, cần học cách nhường nhau trong quyết định.';
  else {
    const who = husbandOlder ? 'Chồng' : 'Vợ';
    if (ageDiff <= 3) ageNote = `${who} lớn hơn ${ageDiff} tuổi — khoảng cách vừa phải, dễ hiểu nhau.`;
    else if (ageDiff <= 6) ageNote = `${who} lớn hơn ${ageDiff} tuổi — người lớn dẫn dắt, người nhỏ mang năng lượng mới.`;
    else ageNote = `Chênh ${ageDiff} tuổi — cần thấu hiểu quan điểm của nhau về thế hệ và kỳ vọng.`;
  }

  return {
    person1: { zodiac: `${ZODIAC_VI[z1]} (${ZODIAC_ANIMAL[z1]})`, element: STEM_ELEMENT[s1], year: y1, gender: person1.gender },
    person2: { zodiac: `${ZODIAC_VI[z2]} (${ZODIAC_ANIMAL[z2]})`, element: STEM_ELEMENT[s2], year: y2, gender: person2.gender },
    zodiacRelation: zodiacRel,
    elementRelation: elementRel,
    overall,
    ageNote,
  };
}

module.exports = { analyzeCompatibility };
