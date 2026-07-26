const axios = require('axios');

// ─── Từ điển ý nghĩa 14 chính tinh (nguồn: ziwei-doushu / cổ điển) ──────────
const STAR_MEANINGS = {
  '紫微': 'Đế vương · Tôn quý · Lãnh đạo · Tự lập — sao chủ mệnh, chủ về địa vị và uy quyền',
  '天机': 'Trí tuệ · Biến hóa · Mưu lược · Tháo vát — sao thiện biến, chủ về tư duy và chiến lược',
  '太阳': 'Dương cương · Quan quý · Hào phóng · Phụ quý — sao công danh, chủ về nam mệnh và danh tiếng',
  '武曲': 'Tài phú · Cương nghị · Quả đoán · Cô tú — sao tài tinh, chủ về tiền bạc và quyết đoán',
  '天同': 'Ôn hòa · Hưởng phúc · Tùy duyên · Phúc thọ — sao phúc thọ, chủ về hưởng thụ và an nhàn',
  '廉贞': 'Tài nghệ · Hình tù · Đào hoa · Đa năng — sao đa tình, vừa chủ tài hoa vừa chủ hình pháp',
  '天府': 'Tài khố · Trầm trọng · Bảo thủ · Vượng tài — sao nam đẩu chủ khố, chủ về tích lũy và bảo tồn',
  '太阴': 'Nhu mỹ · Tài phú · Âm nhu · Bất động sản — sao âm tài, chủ về phụ nữ và tài sản ngầm',
  '贪狼': 'Dục vọng · Đào hoa · Đa tài · Đa nghệ — sao đào hoa, chủ về ham muốn và tài năng đa dạng',
  '巨门': 'Khẩu thiệt · Thị phi · Thiện biện · Ám tinh — sao ám, chủ về khẩu tài và thị phi',
  '天相': 'Phụ tá · Hành chính · Ấn thụ · Công bình — sao ấn, chủ về văn thư và hành chính',
  '天梁': 'Âm hộ · Y dược · Trưởng bối · Giải ách — sao thọ tinh, chủ về bảo hộ và y dược',
  '七杀': 'Tướng tinh · Quả quyết · Cô khắc · Khai phá — sao tướng, chủ về quyết đoán và xung phá',
  '破军': 'Khai sáng · Biến động · Phá hoại · Mở đường — sao phá, chủ về đổi mới và phá cũ lập mới',
};

// ─── Bảng cách cục cổ điển (dịch và tổng hợp từ ziwei-doushu patterns.ts) ────
const PATTERNS_DB = [
  // ── Thượng cách (excellent) ──────────────────────────────────────────────
  {
    id: 'quan_than_khanh_hoi',
    name: 'Quân Thần Khánh Hội (君臣庆会)',
    level: 'excellent',
    desc: 'Tử Vi hội Tả Phụ Hữu Bật tại tam phương — Đế vương được hiền thần phò tá, chủ đại phú đại quý. Cả đời quý nhân không ngớt, hợp đường chính trị, thương nghiệp cao vị, lãnh đạo đa lĩnh vực. Cổ thư: "Quân thần khánh hội, tài năng xuất chúng".',
    check: (sf, ms) => sf.has('紫微') && sf.has('左辅') && sf.has('右弼'),
  },
  {
    id: 'tu_phu_dong_cung',
    name: 'Tử Phủ Đồng Cung (紫府同宫)',
    level: 'excellent',
    desc: 'Tử Vi và Thiên Phủ đồng cung hay hội chiếu — cách cục "Tử Phủ triều viên", bậc nhất tử vi. Bản tính cương nghị mà nhân hậu, có khí chất lãnh đạo bẩm sinh, trung niên về sau công danh hiển đạt, tài lộc dồi dào.',
    check: (sf) => sf.has('紫微') && sf.has('天府'),
  },
  {
    id: 'phu_tuong_trieu_vien',
    name: 'Phủ Tướng Triều Viên (府相朝垣)',
    level: 'excellent',
    desc: 'Thiên Phủ Thiên Tướng phân thủ tam phương tứ chính Mệnh cung — văn võ song toàn, quyền ấn lưỡng huy. Chủ cả đời y thực phong túc, địa vị cao quý. Cổ thư: "Phủ tướng triều viên thiên chung thực lộc", thường thấy ở chính giới và quản lý doanh nghiệp.',
    check: (sf) => sf.has('天府') && sf.has('天相'),
  },
  {
    id: 'duong_luong_xuong_loc',
    name: 'Dương Lương Xương Lộc (阳梁昌禄)',
    level: 'excellent',
    desc: 'Thái Dương, Thiên Lương, Văn Xương, Lộc Tồn bốn sao hội mệnh cung tam phương — gọi là "sao khoa bảng", chủ thanh quý hiển đạt, học vấn thi cử cực tốt. Hợp con đường học thuật, văn giáo, nghiên cứu, chuyên gia chứng chỉ, công danh dễ thành.',
    check: (sf) => sf.has('太阳') && sf.has('天梁') && sf.has('文昌') && sf.has('禄存'),
  },
  {
    id: 'vu_tham_cach',
    name: 'Vũ Tham Cách (武贪格)',
    level: 'excellent',
    desc: 'Vũ Khúc Tham Lang hội mệnh — tài tinh và đào hoa dục vọng tinh giao huy. Cổ thư: "Vũ Tham bất phát thiếu niên nhân" — sau 30 tuổi mới tích lũy bùng phát. Chủ trung niên trở đi đại phú đại quý, tài nguyên đến từ nhân mạch và giao tế. Hợp tài chính, đầu tư, kinh doanh, giải trí.',
    check: (sf) => sf.has('武曲') && sf.has('贪狼'),
  },
  {
    id: 'co_nguyet_dong_luong',
    name: 'Cơ Nguyệt Đồng Lương (机月同梁)',
    level: 'excellent',
    desc: 'Thiên Cơ, Thái Âm, Thiên Đồng, Thiên Lương bốn sao hội chiếu mệnh tài quan di — văn chất lịch thiện, thông minh thiện mưu. Hợp nhất công chức, học thuật, văn nghệ, y tế, dịch vụ — những ngành cần tích lũy ổn định. Không hợp mạo hiểm đầu cơ lớn.',
    check: (sf) => sf.has('天机') && sf.has('太阴') && sf.has('天同') && sf.has('天梁'),
  },
  {
    id: 'sat_pha_lang',
    name: 'Sát Phá Lang (杀破狼)',
    level: 'good',
    desc: 'Thất Sát, Phá Quân, Tham Lang ba sao hội mệnh — mệnh cách khai sáng xông pha. Cả đời biến động nhiều, không cam bằng phẳng, hợp khởi nghiệp, quân cảnh, kinh doanh, bán hàng. Trung niên sau mới ổn định thủ thành, tuổi trẻ dễ vì bốc đồng thất lợi.',
    check: (sf, ms) => {
      const shaCount = ['七杀','破军','贪狼'].filter(s => sf.has(s)).length;
      return shaCount >= 2;
    },
  },
  // ── Trung cách ──────────────────────────────────────────────────────────
  {
    id: 'liem_tuong',
    name: 'Liêm Trinh Thiên Tướng Cách (廉贞天相格)',
    level: 'good',
    desc: 'Liêm Trinh Thiên Tướng đồng cung — ấn thụ cách cục, chủ công bình xử sự, thanh liêm chi danh. Hợp công chức, hành chính quản lý, pháp vụ, quy hoạch. Kỵ gặp Kình Dương Hóa Kỵ thì phản chủ quan phi.',
    check: (sf) => sf.has('廉贞') && sf.has('天相'),
  },
  {
    id: 'vu_that_sat',
    name: 'Vũ Khúc Thất Sát Cách (武曲七杀)',
    level: 'good',
    desc: 'Vũ Khúc Thất Sát đồng cung hay hội chiếu — tướng tinh phối tài tinh, chủ quả quyết cương nghị, lý tài năng lực mạnh. Hợp tài chính, quân cảnh, khởi nghiệp. Kỵ Hóa Kỵ sát tinh, bằng không hung hiểm. Cả đời phấn đấu, tích tài nhưng lo toan nhiều.',
    check: (sf) => sf.has('武曲') && sf.has('七杀'),
  },
  {
    id: 'nhat_nguyet_dong_cung',
    name: 'Nhật Nguyệt Đồng Cung (日月同宫)',
    level: 'good',
    desc: 'Thái Dương Thái Âm đồng cung hội chiếu — âm dương cân bằng, văn võ kiêm bị. Chủ duyên với bạch phái rất tốt, sự nghiệp thuận lợi, danh tiếng vang xa. Cổ thư gọi là "nhật nguyệt song minh".',
    check: (sf) => sf.has('太阳') && sf.has('太阴'),
  },
  {
    id: 'thien_dong_thien_luong',
    name: 'Thiên Đồng Thiên Lương Cách (天同天梁格)',
    level: 'good',
    desc: 'Thiên Đồng Thiên Lương đồng cung — phúc tinh và âm tinh đồng hội, chủ khoan hậu hiền lành, hay giúp người. Hợp y tế, giáo dục, tôn giáo, công ích xã hội. Nhưng thiên ôn hòa bảo thủ, khó thành đại phú đại quý.',
    check: (sf) => sf.has('天同') && sf.has('天梁'),
  },
  // ── Trợ lực ─────────────────────────────────────────────────────────────
  {
    id: 'phu_bat_hiep_menh',
    name: 'Phụ Bật Hội Chiếu (辅弼夹命/同会)',
    level: 'good',
    desc: 'Tả Phụ Hữu Bật đồng hội tam phương — cả đời quý nhân không ngớt, gặp hung hóa cát. Hợp quan lộ, quản lý doanh nghiệp lớn, có quý nhân đề bạt. Cổ thư: "Tả Phụ Hữu Bật, trọn đời phúc hậu".',
    check: (sf) => sf.has('左辅') && sf.has('右弼'),
  },
  {
    id: 'xuong_khuc_hoi_chieu',
    name: 'Xương Khúc Hội Chiếu (昌曲夹命/同会)',
    level: 'good',
    desc: 'Văn Xương Văn Khúc đồng hội mệnh cung tam phương — chủ thông minh tuấn tú, văn tài xuất chúng. Hợp văn giáo, học thuật, nghệ thuật, viết lách. Cổ thư: "Xương Khúc hiệp mệnh chủ khoa giáp", có lợi nhất cho thi cử.',
    check: (sf) => sf.has('文昌') && sf.has('文曲'),
  },
  {
    id: 'khui_viet_hoi_chieu',
    name: 'Khôi Việt Hội Chiếu (魁钺夹命/同会)',
    level: 'good',
    desc: 'Thiên Khôi Thiên Việt đồng hội — chủ "thiên ất quý nhân" phù hộ, các thời điểm then chốt luôn có quý nhân xuất hiện trợ giúp bất ngờ. Thi cử, xin việc, lúc nguy khốn đều có cứu tinh.',
    check: (sf) => sf.has('天魁') && sf.has('天钺'),
  },
  {
    id: 'song_loc_trieu_vien',
    name: 'Song Lộc Triều Viên (双禄朝垣)',
    level: 'excellent',
    desc: 'Hóa Lộc và Lộc Tồn đồng hội tam phương tứ chính Mệnh cung — tài nguyên ào đến, y thực phong túc. Cổ thư: "Song lộc triều viên, giàu sánh Đào Chu" — cả đời không lo về tài, nhiều khi chính tài và ngoại tài đều có.',
    check: (sf) => sf.has('禄存') && sf.has('化禄'),
  },
  // ── Hung cách (cần chú ý) ──────────────────────────────────────────────
  {
    id: 'hoa_ky_nhap_menh',
    name: 'Hóa Kỵ Nhập Mệnh (化忌入命)',
    level: 'caution',
    desc: 'Hóa Kỵ tọa mệnh — sao chủ trở ngại, cản trở, lo âu nhập bản cung. Chủ cuộc đời nhiều biến trắc, thường tự cản mình. Cần tu dưỡng tâm thái, tránh cố chấp. Hóa Kỵ không phải định mệnh xấu — là bài học để vượt qua.',
    check: (sf, ms) => ms.some(s => s.includes('化忌')),
  },
  {
    id: 'kinh_duong_da_la_hiep_menh',
    name: 'Kình Đà Hội Chiếu Mệnh (擎羊陀罗会命)',
    level: 'caution',
    desc: 'Kình Dương hoặc Đà La hội chiếu mệnh cung — sao sát tinh chủ đao thương, cuộc đời dễ va vấp, lao lực. Cần cẩn thận trong quyết định lớn, tránh xung đột bạo lực. Có thể hóa giải bằng đức hạnh và cẩn trọng.',
    check: (sf) => sf.has('擎羊') || sf.has('陀罗'),
  },
  {
    id: 'dia_khong_dia_kiep',
    name: 'Không Kiếp Hội Chiếu (空劫夹命/同会)',
    level: 'caution',
    desc: 'Địa Không Địa Kiếp hội chiếu mệnh cung — chủ tiền tài đến rồi đi, tư tưởng thoát tục, dễ đi theo tôn giáo triết học. Cổ thư: "Không Kiếp hiệp mệnh, tài không tụ". Hợp kỹ nghệ, tôn giáo, nghiên cứu — không nặng vật chất.',
    check: (sf) => sf.has('地空') && sf.has('地劫'),
  },
  {
    id: 'hoa_tam',
    name: 'Hỏa Tham/Linh Tham Cách (火贪/铃贪格)',
    level: 'excellent',
    desc: 'Tham Lang gặp Hỏa Tinh hoặc Linh Tinh đồng cung hay tam phương — chủ đột phát hoành tài, cơ hội đến bất ngờ. Cổ thư: "Tham Lang gặp Hỏa Linh, tất phát hoành tài" — nhưng đến nhanh đi cũng nhanh, cần biết dừng đúng lúc.',
    check: (sf) => sf.has('贪狼') && (sf.has('火星') || sf.has('铃星')),
  },
];

// ─── Phát hiện cách cục từ dữ liệu iztro ────────────────────────────────────
function detectZiweiPatterns(palaces) {
  if (!palaces?.length) return [];

  // Tập hợp tên sao từ tam phương tứ chính Mệnh cung (命宫 + 财帛 + 官禄 + 迁移)
  const TAM_PHUONG = new Set(['命宫', '财帛', '官禄', '迁移']);
  const sanFangStars = new Set();
  let menhStars = [];

  palaces.forEach(p => {
    const allStars = [
      ...(p.majorStars || []).map(s => s.name),
      ...(p.minorStars || []).map(s => s.name),
    ];
    if (TAM_PHUONG.has(p.name)) {
      allStars.forEach(n => sanFangStars.add(n));
    }
    if (p.name === '命宫') {
      menhStars = allStars;
    }
  });

  return PATTERNS_DB
    .filter(pat => pat.check(sanFangStars, menhStars))
    .map(pat => ({ name: pat.name, level: pat.level, desc: pat.desc }));
}

// ─── Build prompt ────────────────────────────────────────────────────────────
function buildPrompt(userData) {
  const genderLabel = userData.gender === 'male' ? 'Nam' : 'Nữ';
  const birthday = userData.birthday || '?';

  let context = `Thân chủ: ${genderLabel}, sinh ngày ${birthday}.\n`;

  const ziwei = userData.ziweiData;
  if (ziwei?.summary) {
    const s = ziwei.summary;
    context += `\n=== TỬ VI ĐẨU SỐ ===\n`;
    context += `Bản mệnh: ${s.soul || '?'} | Ngũ hành cục: ${s.fiveElementsClass || '?'}\n`;

    if (s.menh) {
      const maj = (s.menh.majorStars || []).map(x => x.name).join(', ') || 'không có';
      const min = (s.menh.minorStars || []).map(x => x.name).join(', ') || 'không có';
      context += `Cung Mệnh [${s.menh.name}]: Chính tinh: ${maj}. Phụ tinh: ${min}.\n`;
      // Thêm từ khoá ý nghĩa sao chính trong Mệnh
      const keywords = (s.menh.majorStars || [])
        .map(x => STAR_MEANINGS[x.name] ? `  • ${x.name}: ${STAR_MEANINGS[x.name]}` : null)
        .filter(Boolean).join('\n');
      if (keywords) context += `Ý nghĩa sao Mệnh:\n${keywords}\n`;
    }
    if (s.than) {
      const maj = (s.than.majorStars || []).map(x => x.name).join(', ') || 'không có';
      context += `Cung Thân [${s.than.name}]: Chính tinh: ${maj}.\n`;
    }

    const palaces = ziwei.rawAstrolabe?.palaces;
    if (palaces?.length) {
      context += `\n12 Cung:\n`;
      palaces.forEach(p => {
        const stars = (p.majorStars || []).map(x => x.name).join(', ') || '—';
        const flag = p.isOriginalPalace ? ' [MỆNH]' : p.isBodyPalace ? ' [THÂN]' : '';
        context += `  ${p.name}${flag} (${p.earthlyBranch}): ${stars}\n`;
      });

      // Phát hiện cách cục
      const patterns = detectZiweiPatterns(palaces);
      if (patterns.length > 0) {
        context += `\n=== CÁCH CỤC PHÁT HIỆN ===\n`;
        patterns.forEach(pat => {
          const levelLabel = pat.level === 'excellent' ? '⭐ Thượng cách' : pat.level === 'good' ? '✦ Trung cách' : '⚠ Cần chú ý';
          context += `[${levelLabel}] ${pat.name}\n→ ${pat.desc}\n\n`;
        });
      }
    }

    context += `*Lưu ý quan trọng: Dữ liệu sao trên là CHÍNH XÁC từ phần mềm iztro. Tuyệt đối không tự bịa thêm sao. Luận giải chỉ được dựa vào các sao đã liệt kê.*\n`;
  }

  if (userData.janovaRawOutput) {
    const j = userData.janovaRawOutput;
    context += `\n=== NHÂN TƯỚNG HỌC ===\n`;
    context += `Mũi: ${j.mui || 'N/A'}, Tai: ${j.tai || 'N/A'}, Trán: ${j.tran || 'N/A'}\n`;
  }

  const userPrompt = `Hãy luận giải CHI TIẾT VẬN MỆNH cho thân chủ dựa trên toàn bộ dữ liệu dưới đây.

${context}

Yêu cầu bài luận giải (viết thành văn hoàn chỉnh, chia tiêu đề rõ ràng bằng markdown ##):
1. **Tổng quan bản mệnh** — nêu bật bản mệnh, cục, các cách cục nổi bật và ý nghĩa cốt lõi.
2. **Tính cách & Tiềm năng** — phân tích từ Cung Mệnh, chính tinh và cách cục.
3. **Sự nghiệp & Tài lộc** — phân tích từ Cung Quan Lộc, Tài Bạch và các sao liên quan.
4. **Tình duyên & Gia đạo** — từ Cung Phu Thê và Tử Tức.
5. **Sức khỏe & Hạn vận** — từ Cung Tật Ách và tổng thể lá số.
6. **Lời khuyên hóa giải** — dựa trên cách cục và các sao hung, gợi ý hướng cải mệnh cụ thể.

Văn phong: huyền bí, sâu sắc, thấu tình đạt lý — vừa cảnh tỉnh vừa mang lại hy vọng. Dùng ngôn ngữ của một đại sư Đông phương, không dùng ngôn ngữ khoa học khô khan.`;

  return userPrompt;
}

// ─── Gọi DeepSeek API ────────────────────────────────────────────────────────
async function callDeepSeekAPI(userData) {
  const systemPrompt = `Bạn là một Đại sư Tử Vi Đẩu Số và Nhân Tướng học phương Đông với hơn 40 năm kinh nghiệm, am hiểu sâu sắc các cổ thư như "Tử Vi Đẩu Số Toàn Thư", "Cốt Tủy Phú", "Thiên Kỷ". Bạn luận giải dựa trên các cách cục cổ điển và ý nghĩa từng chính tinh. Văn phong huyền bí, sâu sắc, thấu tình đạt lý — vừa cảnh tỉnh vừa mang lại hy vọng cho thân chủ.`;

  const userPrompt = buildPrompt(userData);

  if (!process.env.DEEPSEEK_API_KEY) {
    return {
      fullTextReading: '[MOCK] ' + userPrompt.slice(0, 400),
      summary1Min: 'Bản mệnh đang ở giai đoạn chuyển vận mạnh, cần giữ tâm vững và hành động đúng thời.',
    };
  }

  const response = await axios.post(
    `${process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com'}/chat/completions`,
    {
      model: 'deepseek-v4-pro',
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      temperature: 0.7,
      max_tokens: 4000,
    },
    {
      headers: {
        Authorization: `Bearer ${process.env.DEEPSEEK_API_KEY}`,
        'Content-Type': 'application/json',
      },
    }
  );

  const fullText = response.data.choices[0].message.content;
  return {
    fullTextReading: fullText,
    summary1Min: fullText.slice(0, 500),
  };
}

// ─── Compatibility prompt ────────────────────────────────────────────────────
async function callDeepSeekForCompatibility(compatResult, ziwei1, ziwei2) {
  const { person1, person2, zodiacRelation, elementRelation, overall, ageNote } = compatResult;

  const p1Menh = (ziwei1?.summary?.menh?.majorStars || []).map(s => s.name).join(', ') || '—';
  const p2Menh = (ziwei2?.summary?.menh?.majorStars || []).map(s => s.name).join(', ') || '—';

  const context = `
HAI THÂN CHỦ XIN XEM DUYÊN HÔN NHÂN:

Người Nam: Sinh năm ${person1.year} · Tuổi ${person1.zodiac} · Ngũ hành mệnh: ${person1.element}
  Cung Mệnh Tử Vi: ${p1Menh}
  Ngũ hành cục: ${ziwei1?.summary?.fiveElementsClass || '?'}

Người Nữ: Sinh năm ${person2.year} · Tuổi ${person2.zodiac} · Ngũ hành mệnh: ${person2.element}
  Cung Mệnh Tử Vi: ${p2Menh}
  Ngũ hành cục: ${ziwei2?.summary?.fiveElementsClass || '?'}

PHÂN TÍCH TUỔI:
- Mối quan hệ con giáp: [${zodiacRelation.label}] — ${zodiacRelation.desc}
- Ngũ hành tương tác: [${elementRelation.label}] — ${elementRelation.desc}
- Khoảng cách tuổi: ${ageNote}
- Tổng đánh giá: ${overall.label}

*Lưu ý: Dữ liệu sao Tử Vi trên là CHÍNH XÁC từ iztro. Chỉ luận giải dựa trên sao đã liệt kê.*
`;

  const userPrompt = `Hãy luận giải CHI TIẾT về sự tương hợp hôn nhân giữa hai thân chủ dựa trên toàn bộ dữ liệu dưới đây.

${context}

Yêu cầu bài luận giải (viết thành văn hoàn chỉnh, chia tiêu đề rõ ràng bằng markdown ##):
1. **Tổng quan duyên phận** — đánh giá tổng hợp về sự tương hợp, có phải duyên số không.
2. **Điểm mạnh của cặp đôi** — những điểm bổ trợ, hợp nhau giữa hai người.
3. **Thách thức cần vượt qua** — những điểm xung khắc, dễ gây mâu thuẫn.
4. **Hôn nhân & Gia đạo** — dự đoán cuộc sống hôn nhân, con cái, tài lộc chung.
5. **Lời khuyên** — hướng dẫn cụ thể để duyên lành thành hôn nhân bền vững.

Văn phong: huyền bí, sâu sắc, chân tình — vừa thực tế vừa mang lại hy vọng cho cặp đôi.`;

  const systemPrompt = `Bạn là một Đại sư Tử Vi Đẩu Số và Hôn Nhân học phương Đông với hơn 40 năm kinh nghiệm, am hiểu sâu sắc về sánh đôi tuổi tác, ngũ hành tương sinh tương khắc, và ý nghĩa các sao trong hôn nhân. Văn phong huyền bí, sâu sắc, thấu tình đạt lý.`;

  if (!process.env.DEEPSEEK_API_KEY) {
    return `[MOCK] Đây là bài luận giải thử nghiệm cho cặp ${person1.zodiac} & ${person2.zodiac}. Cần cấu hình DEEPSEEK_API_KEY để nhận bài luận giải thật.`;
  }

  const response = await axios.post(
    `${process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com'}/chat/completions`,
    { model:'deepseek-v4-pro', messages:[{ role:'system', content:systemPrompt },{ role:'user', content:userPrompt }], temperature:0.7, max_tokens:3000 },
    { headers:{ Authorization:`Bearer ${process.env.DEEPSEEK_API_KEY}`, 'Content-Type':'application/json' } }
  );
  return response.data.choices[0].message.content;
}

// ─── Preset-question answer ──────────────────────────────────────────────────

/**
 * Generate an AI answer for a single preset question.
 *
 * @param {object} question    - from preset_questions/{qId}: { text, promptHint, qId, category }
 * @param {object} profileData - user profile with birthday, gender, ziweiData
 * @returns {Promise<string>}  - the answer text
 */
async function callDeepSeekForQuestion(question, profileData) {
  const genderLabel = profileData.gender === 'male' ? 'Nam' : 'Nữ';
  const birthday    = profileData.birthday || '?';

  let context = `Thân chủ: ${genderLabel}, sinh ngày ${birthday}.\n`;

  const ziwei = profileData.ziweiData;
  if (ziwei?.summary) {
    const s = ziwei.summary;
    context += `\n=== TỬ VI ĐẨU SỐ ===\n`;
    context += `Bản mệnh: ${s.soul || '?'} | Ngũ hành cục: ${s.fiveElementsClass || '?'}\n`;
    if (s.menh) {
      const maj = (s.menh.majorStars || []).map(x => x.name).join(', ') || 'không có';
      const min = (s.menh.minorStars || []).map(x => x.name).join(', ') || 'không có';
      context += `Cung Mệnh: Chính tinh: ${maj}. Phụ tinh: ${min}.\n`;
      const keywords = (s.menh.majorStars || [])
        .map(x => STAR_MEANINGS[x.name] ? `  • ${x.name}: ${STAR_MEANINGS[x.name]}` : null)
        .filter(Boolean).join('\n');
      if (keywords) context += `Ý nghĩa sao Mệnh:\n${keywords}\n`;
    }
    const palaces = ziwei.rawAstrolabe?.palaces;
    if (palaces?.length) {
      context += `\n12 Cung:\n`;
      palaces.forEach(p => {
        const stars = (p.majorStars || []).map(x => x.name).join(', ') || '—';
        const flag = p.isOriginalPalace ? ' [MỆNH]' : p.isBodyPalace ? ' [THÂN]' : '';
        context += `  ${p.name}${flag}: ${stars}\n`;
      });
      const patterns = detectZiweiPatterns(palaces);
      if (patterns.length > 0) {
        context += `\nCách cục: ${patterns.map(p => p.name).join(', ')}\n`;
      }
    }
    context += `*Chỉ luận giải dựa trên sao đã liệt kê — không tự bịa thêm sao.*\n`;
  }

  const systemPrompt = `Bạn là một Đại sư Tử Vi Đẩu Số với hơn 40 năm kinh nghiệm. Trả lời câu hỏi của thân chủ dựa trên lá số Tử Vi đã cung cấp. Văn phong huyền bí, sâu sắc, thực tiễn — không dùng ngôn ngữ khô khan.`;

  const userPrompt = `Hướng dẫn luận giải: ${question.promptHint}\n\nThân chủ hỏi: "${question.text}"\n\n${context}\nHãy trả lời câu hỏi trên một cách chi tiết, sâu sắc, viết thành văn hoàn chỉnh tự nhiên (400–600 từ).`;

  if (!process.env.DEEPSEEK_API_KEY) {
    return `[MOCK] Trả lời cho câu hỏi: "${question.text}"`;
  }

  const response = await axios.post(
    `${process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com'}/chat/completions`,
    {
      model:       'deepseek-v4-pro',
      messages:    [{ role: 'system', content: systemPrompt }, { role: 'user', content: userPrompt }],
      temperature: 0.7,
      max_tokens:  2000,
    },
    {
      headers: { Authorization: `Bearer ${process.env.DEEPSEEK_API_KEY}`, 'Content-Type': 'application/json' },
      timeout: 45000,
    }
  );

  return response.data.choices[0].message.content;
}

module.exports = { callDeepSeekAPI, callDeepSeekForCompatibility, callDeepSeekForQuestion };
