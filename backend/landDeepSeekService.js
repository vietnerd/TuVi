/**
 * Land Feng Shui DeepSeek Service
 * Prompt engine cho phân tích Phong Thủy Đất đai (Loan Đầu · Hình Thế)
 */
const axios = require('axios');

// ─── Từ điển 8 hướng → Bát Quái + ý nghĩa Loan Đầu ──────────────────────────
const DIRECTION_MEANINGS = {
  'BẮC':     { trigram: 'Khảm ☵', element: 'Thủy', meaning: 'Cung Khảm · Thủy khí vượng, chủ trí tuệ và sự nghiệp bền vững. Nhà hướng Bắc cần chú trọng ánh sáng tự nhiên vì ít nắng.' },
  'ĐÔNG BẮC':{ trigram: 'Cấn ☶', element: 'Thổ', meaning: 'Cung Cấn · Sơn khí, chủ sự tích lũy và bền vững. Hướng này lợi cho bất động sản dài hạn, kho tàng.' },
  'ĐÔNG':    { trigram: 'Chấn ☳', element: 'Mộc', meaning: 'Cung Chấn · Mộc khí vượng, chủ khởi đầu và sinh khí. Hướng Đông đón nắng sớm, phù hợp nhà ở gia đình trẻ.' },
  'ĐÔNG NAM':{ trigram: 'Tốn ☴', element: 'Mộc', meaning: 'Cung Tốn · Phong khí, chủ tài lộc và giao thương. Đây là một trong những hướng được ưa chuộng nhất trong dân gian.' },
  'NAM':     { trigram: 'Ly ☲', element: 'Hỏa', meaning: 'Cung Ly · Hỏa khí, chủ danh tiếng và học vấn. Hướng Nam đón nắng nhiều, mang dương khí mạnh, cát cho văn phòng và phòng học.' },
  'TÂY NAM': { trigram: 'Khôn ☷', element: 'Thổ', meaning: 'Cung Khôn · Địa khí, chủ nữ mệnh và gia đình. Hướng Tây Nam hợp với nhà nuôi dưỡng gia đình, cần chú ý không bị chắn sáng.' },
  'TÂY':     { trigram: 'Đoài ☱', element: 'Kim', meaning: 'Cung Đoài · Kim khí, chủ tài chính và con trẻ. Hướng Tây nhận nắng chiều, cần che chắn để tránh dương khí quá mạnh buổi tối.' },
  'TÂY BẮC': { trigram: 'Càn ☰', element: 'Kim', meaning: 'Cung Càn · Thiên khí, chủ nam mệnh và địa vị xã hội. Hướng Tây Bắc được coi là hướng của bậc trưởng thượng, lợi cho kinh doanh.' },
};

// ─── Build prompt ─────────────────────────────────────────────────────────────
function buildLandPrompt(data) {
  const {
    heading,
    directionName,
    geometry,
    elevationPatterns = [],
    shaChiFactors = [],
    surveyAnswers = {},
    ownerInfo = {},
    score,
    grade,
    gradeLabel,
    rawScores,
  } = data;

  const dir = DIRECTION_MEANINGS[directionName] || DIRECTION_MEANINGS['NAM'];
  const ownerGender = ownerInfo.gender === 'female' ? 'Nữ' : 'Nam';
  const intendedUse = ownerInfo.intendedUse || 'nhà ở';

  let context = `=== THÔNG TIN THỬA ĐẤT ===\n`;
  context += `Mục đích sử dụng: ${intendedUse}\n`;
  context += `Hướng mặt tiền: ${heading}° (${directionName}) — ${dir.trigram} · Ngũ hành ${dir.element}\n`;
  context += `Ý nghĩa hướng: ${dir.meaning}\n\n`;

  context += `=== HÌNH THẾ ĐẤT ===\n`;
  context += `Diện tích: ${geometry.areaM2} m² · Chu vi: ${geometry.perimeterM} m\n`;
  context += `Chiều rộng mặt tiền: ${geometry.frontWidthM}m · Chiều rộng phía hậu: ${geometry.backWidthM}m\n`;
  context += `Phân loại hình dạng: ${geometry.shape.toUpperCase()}\n`;
  context += `${geometry.shapeDesc}\n\n`;

  if (elevationPatterns.length > 0) {
    context += `=== ĐỊA HÌNH & ĐỘ CAO ===\n`;
    elevationPatterns.forEach(p => {
      context += `[${p.level === 'excellent' ? '⭐ Thượng cách' : p.level === 'good' ? '✦ Tốt' : '⚠ Cần chú ý'}] ${p.label}\n`;
      context += `→ ${p.desc}\n\n`;
    });
  }

  if (surveyAnswers.backsideFeature) {
    context += `=== KHẢO SÁT THỰC ĐỊA ===\n`;
    const featureMap = {
      high_ground_mountain: 'Gò cao / Núi (Tọa Sơn)',
      neighboring_building_high: 'Nhà cao tầng phía sau',
      low_ground_water: 'Đất thấp / Ao hồ phía sau',
      flat: 'Địa hình bằng phẳng',
      open_space_road: 'Không gian mở / Đường phía trước',
    };
    context += `Phía sau: ${featureMap[surveyAnswers.backsideFeature] || surveyAnswers.backsideFeature}\n`;
    if (surveyAnswers.leftFlankFeature) context += `Bên trái (Thanh Long): ${featureMap[surveyAnswers.leftFlankFeature] || surveyAnswers.leftFlankFeature}\n`;
    if (surveyAnswers.rightFlankFeature) context += `Bên phải (Bạch Hổ): ${featureMap[surveyAnswers.rightFlankFeature] || surveyAnswers.rightFlankFeature}\n`;
    if (surveyAnswers.waterFlowDirection) {
      const waterMap = { flows_toward_land: 'Chảy vào đất (Nạp Thủy — CÁT)', flows_away: 'Chảy ra xa đất (Thoát Thủy — cần lưu ý)', stagnant: 'Nước đứng', none: 'Không có dòng nước gần' };
      context += `Thủy pháp: ${waterMap[surveyAnswers.waterFlowDirection] || surveyAnswers.waterFlowDirection}\n`;
    }
    context += '\n';
  }

  if (shaChiFactors.length > 0) {
    context += `=== SÁT KHÍ PHÁT HIỆN ===\n`;
    shaChiFactors.forEach(s => {
      context += `⚠ ${s.label}: ${s.desc}\n`;
    });
    context += '\n';
  }

  context += `=== ĐIỂM SỐ TỔNG HỢP ===\n`;
  context += `Điểm đất: ${score}/100 — ${gradeLabel}\n`;
  context += `Thành phần: Hình thế ${rawScores.shape > 0 ? '+' : ''}${rawScores.shape} · Địa hình ${rawScores.elevation > 0 ? '+' : ''}${rawScores.elevation} · Sát khí ${rawScores.shaChi}\n\n`;

  const prompt = `Hãy luận giải CHI TIẾT phong thủy mảnh đất theo Loan Đầu Hình Thế học dựa trên toàn bộ dữ liệu sau đây.

${context}

Chủ đất: ${ownerGender}, ${ownerInfo.birthYear ? `sinh năm ${ownerInfo.birthYear}` : 'chưa cung cấp tuổi'}, mục đích: ${intendedUse}.

Yêu cầu bài luận giải (viết thành văn hoàn chỉnh, chia tiêu đề rõ ràng bằng markdown ##):

1. **Tổng quan thế đất** — đánh giá tổng thể dựa trên hướng, hình thế và địa hình. Nói thẳng đây là đất tốt hay xấu và tại sao.

2. **Luận giải Loan Đầu chi tiết** — phân tích Tọa Sơn Hướng Thủy, Thanh Long Bạch Hổ, Minh Đường Huyền Vũ. Lấy số liệu thực tế từ dữ liệu đã cung cấp.

3. **Hình dáng đất & Tài lộc** — luận giải ý nghĩa hình dạng thửa đất ảnh hưởng đến tài lộc, gia nghiệp như thế nào theo cổ thư.

4. **Sát khí & Rủi ro** — nếu có sát khí, phân tích mức độ ảnh hưởng cụ thể. Nếu không có, ghi nhận đây là điểm cộng.

5. **Bản quy hoạch hóa giải** — đây là phần QUAN TRỌNG NHẤT cho người mua đất. Đưa ra chỉ dẫn cụ thể:
   - Vị trí đặt cổng chính tốt nhất (góc nào, hướng nào)
   - Vị trí đắc địa xây nhà chính trên khu đất
   - Nên đào ao/bể bơi ở đâu nếu có điều kiện
   - Góc nào trồng cây cao để chắn sát khí
   - Màu sắc, vật liệu gì phù hợp với ngũ hành của hướng

6. **Lời khuyên cho chủ đất** — dựa trên tuổi/giới tính nếu có, lô đất này có hợp mệnh không? Thời điểm nào nên khởi công xây dựng?

Văn phong: chuyên nghiệp, uy tín như một địa lý sư 30 năm kinh nghiệm — vừa có học thuật cổ điển vừa thực tế và hành động được. Tránh nói chung chung, ưu tiên chỉ dẫn cụ thể.`;

  return prompt;
}

// ─── Gọi DeepSeek API ─────────────────────────────────────────────────────────
async function callDeepSeekLand(analysisData) {
  const systemPrompt = `Bạn là một Địa lý sư phong thủy bậc thầy với hơn 30 năm kinh nghiệm thực địa, tinh thông Loan Đầu Hình Thế học (Form School), Bát Trạch, và quy hoạch đất theo cổ pháp. Bạn đã từng tư vấn cho hàng trăm dự án bất động sản, biệt thự, và khu dân cư. Luận giải của bạn vừa có chiều sâu học thuật Đông phương vừa thực tiễn, giúp chủ đất có thể hành động ngay sau khi đọc xong.`;

  const userPrompt = buildLandPrompt(analysisData);

  if (!process.env.DEEPSEEK_API_KEY) {
    return {
      fullAnalysis: `[MOCK — cần DEEPSEEK_API_KEY]\n\n## Tổng quan thế đất\n\nĐây là bản phân tích mẫu cho đất điểm ${analysisData.score}/100.\n\n${userPrompt.slice(0, 300)}...`,
      summary: `Đất ${analysisData.gradeLabel}. Điểm ${analysisData.score}/100.`,
    };
  }

  let response;
  try {
    response = await axios.post(
      `${process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com'}/chat/completions`,
      {
        model: 'deepseek-v4-pro',
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
        temperature: 0.65,
        max_tokens: 3500,
      },
      {
        headers: {
          Authorization: `Bearer ${process.env.DEEPSEEK_API_KEY}`,
          'Content-Type': 'application/json',
        },
        timeout: 90000,
      }
    );
  } catch (err) {
    console.error('❌ DeepSeek land error:', err.response?.status, JSON.stringify(err.response?.data));
    throw new Error(err.response?.data?.error?.message || err.response?.data?.message || 'Dịch vụ AI tạm thời không khả dụng. Vui lòng thử lại sau.');
  }

  const fullAnalysis = response.data.choices[0].message.content;
  return {
    fullAnalysis,
    summary: fullAnalysis.slice(0, 400),
  };
}

module.exports = { callDeepSeekLand, buildLandPrompt, DIRECTION_MEANINGS };
