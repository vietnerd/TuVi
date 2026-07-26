const axios = require('axios');

const DIRECTIONS = ['BẮC', 'ĐÔNG BẮC', 'ĐÔNG', 'ĐÔNG NAM', 'NAM', 'TÂY NAM', 'TÂY', 'TÂY BẮC'];

function headingToDirection(heading) {
  return DIRECTIONS[Math.round(heading / 45) % 8];
}

const DIRECTION_INFO = {
  'BẮC':      { trigram: 'Khảm ☵', element: 'Thủy', cung: 1, group: 'Đông Trạch',
    catHuong: [
      { dir: 'ĐÔNG NAM', sao: 'Sinh Khí',   note: 'Tài lộc, sự nghiệp, con cái' },
      { dir: 'ĐÔNG',     sao: 'Thiên Y',    note: 'Sức khỏe, may mắn' },
      { dir: 'NAM',      sao: 'Diên Niên',  note: 'Hôn nhân, trường thọ' },
      { dir: 'BẮC',      sao: 'Phục Vị',   note: 'Ổn định, tích lũy' },
    ],
    hungHuong: [
      { dir: 'TÂY',      sao: 'Họa Hại',    note: 'Hao tài, bất hòa nhỏ' },
      { dir: 'ĐÔNG BẮC', sao: 'Lục Sát',   note: 'Bệnh tật, thị phi' },
      { dir: 'TÂY NAM',  sao: 'Ngũ Quỷ',   note: 'Tai họa, kiện cáo' },
      { dir: 'TÂY BẮC',  sao: 'Tuyệt Mạng', note: 'ĐẠI HUNG — tránh tuyệt đối' },
    ],
  },
  'ĐÔNG BẮC': { trigram: 'Cấn ☶', element: 'Thổ', cung: 8, group: 'Tây Trạch',
    catHuong: [
      { dir: 'TÂY',      sao: 'Sinh Khí',   note: 'Tài lộc, thịnh vượng' },
      { dir: 'TÂY BẮC',  sao: 'Thiên Y',    note: 'Sức khỏe, phú quý' },
      { dir: 'TÂY NAM',  sao: 'Diên Niên',  note: 'Hôn nhân, gia đình hòa thuận' },
      { dir: 'ĐÔNG BẮC', sao: 'Phục Vị',   note: 'Ổn định, bền vững' },
    ],
    hungHuong: [
      { dir: 'ĐÔNG',     sao: 'Họa Hại',    note: 'Hao tài, bất hòa' },
      { dir: 'NAM',      sao: 'Lục Sát',    note: 'Bệnh tật, hao tổn' },
      { dir: 'BẮC',      sao: 'Ngũ Quỷ',   note: 'Tai họa, kiện cáo' },
      { dir: 'ĐÔNG NAM', sao: 'Tuyệt Mạng', note: 'ĐẠI HUNG — tránh tuyệt đối' },
    ],
  },
  'ĐÔNG':     { trigram: 'Chấn ☳', element: 'Mộc', cung: 3, group: 'Đông Trạch',
    catHuong: [
      { dir: 'NAM',      sao: 'Sinh Khí',   note: 'Danh tiếng, tài lộc vượng' },
      { dir: 'BẮC',      sao: 'Thiên Y',    note: 'Sức khỏe, trí tuệ' },
      { dir: 'ĐÔNG NAM', sao: 'Diên Niên',  note: 'Hôn nhân bền lâu' },
      { dir: 'ĐÔNG',     sao: 'Phục Vị',   note: 'Ổn định, sinh khí' },
    ],
    hungHuong: [
      { dir: 'ĐÔNG BẮC', sao: 'Họa Hại',    note: 'Hao tài, bất hòa' },
      { dir: 'TÂY BẮC',  sao: 'Lục Sát',   note: 'Bệnh tật, thị phi' },
      { dir: 'TÂY NAM',  sao: 'Ngũ Quỷ',   note: 'Tai họa, kiện cáo' },
      { dir: 'TÂY',      sao: 'Tuyệt Mạng', note: 'ĐẠI HUNG — tránh tuyệt đối' },
    ],
  },
  'ĐÔNG NAM': { trigram: 'Tốn ☴', element: 'Mộc', cung: 4, group: 'Đông Trạch',
    catHuong: [
      { dir: 'BẮC',      sao: 'Sinh Khí',   note: 'Tài lộc, thăng tiến sự nghiệp' },
      { dir: 'NAM',      sao: 'Thiên Y',    note: 'Sức khỏe, bình an' },
      { dir: 'ĐÔNG',     sao: 'Diên Niên',  note: 'Hôn nhân, con cái' },
      { dir: 'ĐÔNG NAM', sao: 'Phục Vị',   note: 'Ổn định, bảo tài' },
    ],
    hungHuong: [
      { dir: 'TÂY NAM',  sao: 'Họa Hại',    note: 'Hao tài, xung đột' },
      { dir: 'ĐÔNG BẮC', sao: 'Lục Sát',   note: 'Bệnh tật, thất bại' },
      { dir: 'TÂY BẮC',  sao: 'Ngũ Quỷ',   note: 'Tai họa, kiện tụng' },
      { dir: 'TÂY',      sao: 'Tuyệt Mạng', note: 'ĐẠI HUNG — tránh tuyệt đối' },
    ],
  },
  'NAM':      { trigram: 'Ly ☲', element: 'Hỏa', cung: 9, group: 'Đông Trạch',
    catHuong: [
      { dir: 'ĐÔNG',     sao: 'Sinh Khí',   note: 'Tài lộc, danh tiếng, học vấn' },
      { dir: 'ĐÔNG NAM', sao: 'Thiên Y',    note: 'Sức khỏe, phú quý' },
      { dir: 'BẮC',      sao: 'Diên Niên',  note: 'Trường thọ, hôn nhân hạnh phúc' },
      { dir: 'NAM',      sao: 'Phục Vị',   note: 'Ổn định, dương khí' },
    ],
    hungHuong: [
      { dir: 'TÂY BẮC',  sao: 'Họa Hại',    note: 'Hao tài, bất hòa' },
      { dir: 'TÂY',      sao: 'Lục Sát',   note: 'Thị phi, kiện cáo' },
      { dir: 'ĐÔNG BẮC', sao: 'Ngũ Quỷ',   note: 'Tai họa, ốm đau' },
      { dir: 'TÂY NAM',  sao: 'Tuyệt Mạng', note: 'ĐẠI HUNG — tránh tuyệt đối' },
    ],
  },
  'TÂY NAM':  { trigram: 'Khôn ☷', element: 'Thổ', cung: 2, group: 'Tây Trạch',
    catHuong: [
      { dir: 'ĐÔNG BẮC', sao: 'Sinh Khí',   note: 'Tài lộc, gia nghiệp vững' },
      { dir: 'TÂY',      sao: 'Thiên Y',    note: 'Sức khỏe, bền lâu' },
      { dir: 'TÂY BẮC',  sao: 'Diên Niên',  note: 'Hôn nhân, quyền lực' },
      { dir: 'TÂY NAM',  sao: 'Phục Vị',   note: 'Ổn định, địa khí' },
    ],
    hungHuong: [
      { dir: 'NAM',      sao: 'Họa Hại',    note: 'Hao tài, xung đột' },
      { dir: 'ĐÔNG NAM', sao: 'Lục Sát',   note: 'Bệnh tật, hao tổn' },
      { dir: 'ĐÔNG',     sao: 'Ngũ Quỷ',   note: 'Tai họa, thị phi' },
      { dir: 'BẮC',      sao: 'Tuyệt Mạng', note: 'ĐẠI HUNG — tránh tuyệt đối' },
    ],
  },
  'TÂY':      { trigram: 'Đoài ☱', element: 'Kim', cung: 7, group: 'Tây Trạch',
    catHuong: [
      { dir: 'TÂY BẮC',  sao: 'Sinh Khí',   note: 'Tài lộc, con cái, sự nghiệp' },
      { dir: 'TÂY NAM',  sao: 'Thiên Y',    note: 'Sức khỏe, phú quý lâu dài' },
      { dir: 'ĐÔNG BẮC', sao: 'Diên Niên',  note: 'Hôn nhân bền vững, gia hòa' },
      { dir: 'TÂY',      sao: 'Phục Vị',   note: 'Ổn định, Kim khí vượng' },
    ],
    hungHuong: [
      { dir: 'ĐÔNG NAM', sao: 'Họa Hại',    note: 'Hao tài, tranh chấp' },
      { dir: 'NAM',      sao: 'Lục Sát',   note: 'Thị phi, bệnh tật' },
      { dir: 'BẮC',      sao: 'Ngũ Quỷ',   note: 'Tai họa, kiện tụng' },
      { dir: 'ĐÔNG',     sao: 'Tuyệt Mạng', note: 'ĐẠI HUNG — tránh tuyệt đối' },
    ],
  },
  'TÂY BẮC':  { trigram: 'Càn ☰', element: 'Kim', cung: 6, group: 'Tây Trạch',
    catHuong: [
      { dir: 'TÂY NAM',  sao: 'Sinh Khí',   note: 'Tài lộc, quyền lực, địa vị' },
      { dir: 'ĐÔNG BẮC', sao: 'Thiên Y',    note: 'Sức khỏe, thọ' },
      { dir: 'TÂY',      sao: 'Diên Niên',  note: 'Hôn nhân, con cái' },
      { dir: 'TÂY BẮC',  sao: 'Phục Vị',   note: 'Ổn định, thiên khí' },
    ],
    hungHuong: [
      { dir: 'ĐÔNG',     sao: 'Họa Hại',    note: 'Hao tài, xung đột' },
      { dir: 'ĐÔNG NAM', sao: 'Lục Sát',   note: 'Bệnh tật, hao tổn' },
      { dir: 'NAM',      sao: 'Ngũ Quỷ',   note: 'Tai họa, kiện cáo' },
      { dir: 'BẮC',      sao: 'Tuyệt Mạng', note: 'ĐẠI HUNG — tránh tuyệt đối' },
    ],
  },
};

function buildHousePrompt(data) {
  const { heading, buildingType, floors, staircasePosition, ownerBirthYear, ownerGender, purpose = 'nhà ở' } = data;

  const dirName = headingToDirection(heading);
  const d = DIRECTION_INFO[dirName] || DIRECTION_INFO['NAM'];

  const buildingDesc = {
    single:            'Nhà trệt / Nhà phố (1 tầng)',
    multi:             `Nhà lầu ${floors || 2} tầng`,
    apartment_balcony: 'Chung cư — hướng ban công',
    apartment_door:    'Chung cư — hướng cửa căn hộ ra hành lang',
    condo:             'Condo / Chung cư nhiều tòa',
  }[buildingType] || buildingType;

  const stairDesc = staircasePosition
    ? { front: 'trước (gần cửa chính)', back: 'sau (sâu trong nhà)', left: 'bên trái', right: 'bên phải' }[staircasePosition]
    : null;

  const catList  = d.catHuong.map(h  => `  • ${h.dir} (${h.sao}): ${h.note}`).join('\n');
  const hungList = d.hungHuong.map(h => `  • ${h.dir} (${h.sao}): ${h.note}`).join('\n');

  const ownerLine = ownerBirthYear
    ? `${ownerGender === 'female' ? 'Nữ' : 'Nam'}, sinh năm ${ownerBirthYear}`
    : ownerGender ? (ownerGender === 'female' ? 'Nữ (chưa cung cấp năm sinh)' : 'Nam (chưa cung cấp năm sinh)') : 'Không cung cấp';

  const context = `=== THÔNG TIN CÔNG TRÌNH ===
Loại: ${buildingDesc}${stairDesc ? `\nCầu thang: phía ${stairDesc}` : ''}
Hướng nhà: ${heading.toFixed(1)}° (${dirName})
Cung Bát Quái: ${d.trigram} — Cung số ${d.cung} — ${d.group}
Ngũ hành hướng: ${d.element}
Mục đích: ${purpose}
Chủ nhà: ${ownerLine}

=== BÁT TRẠCH PRE-COMPUTED ===
4 hướng CÁT:
${catList}
4 hướng HUNG:
${hungList}`;

  return `${context}

Hãy luận giải CHI TIẾT phong thủy nhà theo Bát Trạch Minh Cảnh. Viết tiếng Việt, dùng ## cho tiêu đề:

## 1. Tổng quan Hướng Nhà
Nhận xét tổng thể về hướng ${dirName} (${d.trigram}, ${d.group}). Ngũ hành ${d.element} mang ý nghĩa gì cho gia chủ?

## 2. Bát Trạch — Bản Đồ Năng Lượng
Dựa vào dữ liệu 4 cát 4 hung đã tính, giải thích ý nghĩa thực tế từng hướng. Hướng nào quan trọng nhất cần ưu tiên ngay?

## 3. Bố Trí Phòng Tối Ưu
Chỉ dẫn CỤ THỂ:
- **Cửa chính** → hướng nào? vị trí nào trong nhà?
- **Phòng ngủ chính** → hướng đầu giường, vị trí phòng
- **Bếp** → hướng bếp đun, không đặt ở đâu
- **Bàn làm việc / học** → hướng ngồi tốt nhất
- **Nhà vệ sinh** → vị trí ít ảnh hưởng nhất${stairDesc ? `\n- **Cầu thang** (đang ở phía ${stairDesc}) → đánh giá và khuyến nghị` : ''}

## 4. Màu Sắc & Vật Liệu Hợp Ngũ Hành ${d.element}
- Màu chủ đạo nên dùng / tránh
- Chất liệu, vật liệu phù hợp
- Cây xanh, vật phẩm nên đặt ở đâu

## 5. Hóa Giải & Kích Hoạt Vượng Khí
- Cách kích hoạt hướng Sinh Khí (${d.catHuong[0].dir}) thực tế
- Nếu bố trí hiện tại có phòng/cửa ở hướng Tuyệt Mạng (${d.hungHuong[3].dir}): cách hóa giải
- 3 điều KHÔNG nên làm với nhà hướng này

## 6. Lời Khuyên Cá Nhân
${ownerBirthYear ? `Với chủ nhà sinh năm ${ownerBirthYear}: nhà hướng ${dirName} có hợp mệnh không? Tương sinh hay tương khắc? Điều chỉnh gì để hóa giải nếu không hợp.` : `Lời khuyên cho người ở nhà hướng ${dirName}.`}
Thời điểm tốt để chuyển vào ở, sửa chữa, hay khai trương.

Văn phong: chuyên nghiệp như phong thủy sư 30 năm — học thuật cổ điển + thực tế hiện đại. Ưu tiên chỉ dẫn CỤ THỂ, tránh chung chung.`;
}

async function callDeepSeekHouse(houseData) {
  const system = 'Bạn là phong thủy sư bậc thầy tinh thông Bát Trạch Minh Cảnh và ứng dụng phong thủy nhà ở hiện đại, hơn 30 năm kinh nghiệm tư vấn thực địa tại Việt Nam.';
  const prompt = buildHousePrompt(houseData);

  if (!process.env.DEEPSEEK_API_KEY) {
    return { fullAnalysis: `[MOCK]\n\n${prompt.slice(0, 600)}...`, summary: `Nhà hướng ${headingToDirection(houseData.heading)}.` };
  }

  let res;
  try {
    res = await axios.post(
      `${process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com'}/chat/completions`,
      { model: 'deepseek-v4-pro', messages: [{ role: 'system', content: system }, { role: 'user', content: prompt }], temperature: 0.65, max_tokens: 3500 },
      { headers: { Authorization: `Bearer ${process.env.DEEPSEEK_API_KEY}`, 'Content-Type': 'application/json' }, timeout: 90000 }
    );
  } catch (err) {
    console.error('❌ DeepSeek house error:', err.response?.status, JSON.stringify(err.response?.data));
    throw new Error(err.response?.data?.error?.message || err.response?.data?.message || 'Dịch vụ AI tạm thời không khả dụng. Vui lòng thử lại sau.');
  }

  const fullAnalysis = res.data.choices[0].message.content;
  return { fullAnalysis, summary: fullAnalysis.slice(0, 400) };
}

module.exports = { callDeepSeekHouse, headingToDirection, DIRECTION_INFO };
