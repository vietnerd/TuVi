/**
 * Land Geometry Service
 * Tính toán hình học thửa đất từ polygon GPS coordinates
 * Không cần API — pure math
 */

/**
 * Tính diện tích polygon (Shoelace formula) — đơn vị m²
 * coords: [[lat, lng], ...]
 */
function calcArea(coords) {
  const n = coords.length;
  if (n < 3) return 0;
  // Convert to approximate meters using equirectangular projection
  const R = 6371000;
  const refLat = coords[0][0] * Math.PI / 180;
  const pts = coords.map(([lat, lng]) => [
    lng * Math.PI / 180 * R * Math.cos(refLat),
    lat * Math.PI / 180 * R,
  ]);
  let area = 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    area += pts[i][0] * pts[j][1];
    area -= pts[j][0] * pts[i][1];
  }
  return Math.abs(area / 2);
}

/**
 * Tính chu vi polygon — đơn vị m
 */
function calcPerimeter(coords) {
  let total = 0;
  const n = coords.length;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    total += haversine(coords[i], coords[j]);
  }
  return total;
}

/**
 * Khoảng cách 2 điểm GPS — mét
 */
function haversine([lat1, lng1], [lat2, lng2]) {
  const R = 6371000;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLng = (lng2 - lng1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Tìm cạnh mặt tiền và cạnh hậu dựa trên hướng nhà (heading)
 * Trả về chiều rộng mặt tiền và chiều rộng hậu
 */
function calcFrontBackWidth(coords, headingDeg) {
  // Vector vuông góc với hướng nhà = hướng phân chia trước/sau
  const headingRad = headingDeg * Math.PI / 180;
  // Unit vector theo hướng nhà
  const nx = Math.sin(headingRad);
  const ny = Math.cos(headingRad);

  // Project mỗi điểm lên trục hướng nhà
  const R = 6371000;
  const refLat = coords[0][0] * Math.PI / 180;
  const pts = coords.map(([lat, lng]) => {
    const x = lng * Math.PI / 180 * R * Math.cos(refLat);
    const y = lat * Math.PI / 180 * R;
    return { x, y, proj: x * nx + y * ny };
  });

  // Sort theo projection — nhỏ = phía sau, lớn = phía trước
  const sorted = [...pts].sort((a, b) => a.proj - b.proj);
  const backPts  = sorted.slice(0, Math.ceil(sorted.length / 3));
  const frontPts = sorted.slice(-Math.ceil(sorted.length / 3));

  // Width = spread vuông góc với hướng nhà (trục ngang)
  const perpWidth = (pts) => {
    const perps = pts.map(p => -p.x * ny + p.y * nx); // perpendicular projection
    return Math.max(...perps) - Math.min(...perps);
  };

  return {
    frontWidth: perpWidth(frontPts),
    backWidth:  perpWidth(backPts),
  };
}

/**
 * Phân tích hình dạng đất — cốt lõi Phong Thủy
 */
function classifyLandShape(coords, headingDeg) {
  const area      = calcArea(coords);
  const perimeter = calcPerimeter(coords);
  const n         = coords.length;
  const { frontWidth, backWidth } = calcFrontBackWidth(coords, headingDeg);

  // Compact ratio (circle = 1, irregular = < 1)
  const compactness = (4 * Math.PI * area) / (perimeter ** 2);

  // Width ratio: > 1.1 = nở hậu, < 0.9 = thắt đuôi
  const widthRatio = backWidth / frontWidth;

  let shape, shapeScore, shapeDesc;

  if (widthRatio >= 1.15) {
    shape = 'no_hau';
    shapeScore = 25;
    shapeDesc = 'Đất NỞ HẬU — phía sau rộng hơn phía trước, tượng trưng cho tài lộc tích tụ, con cháu đông đúc, gia nghiệp ngày càng phát triển. Đây là hình thế được cổ thư đánh giá rất cao.';
  } else if (widthRatio <= 0.85) {
    shape = 'that_duoi_chuot';
    shapeScore = -20;
    shapeDesc = 'Đất THẮT ĐUÔI CHUỘT — phía sau hẹp hơn phía trước, khí tụ không được, tài lộc dễ hao tán. Cần đặc biệt lưu ý khi quy hoạch để bù đắp thế đất này.';
  } else if (compactness < 0.6 || n >= 6) {
    shape = 'khuat_goc';
    shapeScore = -10;
    shapeDesc = 'Đất KHUYẾT GÓC — hình dạng không đều, có góc lõm. Cần xác định góc khuyết thuộc cung nào để luận giải ảnh hưởng cụ thể.';
  } else {
    shape = 'vuong_van';
    shapeScore = 15;
    shapeDesc = 'Đất VUÔNG VẮN — hình thế cân đối, khí trường ổn định, dễ quy hoạch, phù hợp nhiều mục đích sử dụng.';
  }

  return {
    shape,
    shapeScore,
    shapeDesc,
    areaM2: Math.round(area),
    perimeterM: Math.round(perimeter),
    frontWidthM: Math.round(frontWidth * 10) / 10,
    backWidthM:  Math.round(backWidth * 10) / 10,
    widthRatio:  Math.round(widthRatio * 100) / 100,
    compactness: Math.round(compactness * 100) / 100,
    vertexCount: n,
  };
}

/**
 * Phân tích elevation data → Tọa Sơn Hướng Thủy
 * elevationGrid: { back, front, left, right, center } — mét
 */
function analyzeElevation(elevationGrid) {
  const { back, front, left, right, center } = elevationGrid;
  const results = [];
  let elevScore = 0;

  // Tọa Sơn: phía sau cao hơn phía trước
  const backFrontDiff = back - front;
  if (backFrontDiff >= 3) {
    elevScore += 30;
    results.push({
      pattern: 'toa_son_huong_thuy',
      level: 'excellent',
      label: 'Tọa Sơn Hướng Thủy',
      desc: `Phía sau cao hơn phía trước ${backFrontDiff.toFixed(1)}m — thế đất ĐẮT GIÁ nhất trong Loan Đầu. Có chỗ dựa vững chắc (Huyền Vũ), phía trước thông thoáng đón khí (Minh Đường). Cổ thư: "Tọa thực sơn, hướng thực thủy — phú quý vạn đại".`,
    });
  } else if (backFrontDiff >= 1) {
    elevScore += 15;
    results.push({
      pattern: 'toa_son_nhe',
      level: 'good',
      label: 'Có Chỗ Dựa Phía Sau',
      desc: `Phía sau cao hơn phía trước ${backFrontDiff.toFixed(1)}m — thế đất có Huyền Vũ hỗ trợ nhẹ. Không hoàn hảo nhưng chấp nhận được, cần chú ý quy hoạch phần phía trước.`,
    });
  } else if (backFrontDiff <= -2) {
    elevScore -= 25;
    results.push({
      pattern: 'ha_thuy',
      level: 'caution',
      label: 'Hạ Thủy — Đất Dốc Ra Sau',
      desc: `Phía sau thấp hơn phía trước ${Math.abs(backFrontDiff).toFixed(1)}m — thế "Hạ Thủy", khí thoát ra sau không tụ được. Đây là một trong những thế đất xấu nhất trong Loan Đầu. Cần biện pháp hóa giải mạnh.`,
    });
  }

  // Thanh Long / Bạch Hổ
  const leftRightDiff = left - right;
  if (leftRightDiff >= 1.5) {
    elevScore += 15;
    results.push({
      pattern: 'thanh_long_cao',
      level: 'good',
      label: 'Thanh Long Cao Hơn Bạch Hổ',
      desc: `Bên trái (Thanh Long) cao hơn bên phải (Bạch Hổ) ${leftRightDiff.toFixed(1)}m — đúng thế chuẩn Loan Đầu. Cổ thư: "Thanh Long cao thì nam mệnh phát". Tốt cho sự nghiệp và tài lộc của chủ nhà.`,
    });
  } else if (leftRightDiff <= -2) {
    elevScore -= 10;
    results.push({
      pattern: 'bach_ho_ap_thanh_long',
      level: 'caution',
      label: 'Bạch Hổ Lấn Thanh Long',
      desc: `Bên phải cao hơn bên trái ${Math.abs(leftRightDiff).toFixed(1)}m — Bạch Hổ lấn Thanh Long, dễ gây tranh chấp, thị phi. Cần trồng cây cao bên trái để cân bằng.`,
    });
  }

  return { elevScore, patterns: results };
}

/**
 * Phân tích Sha Chi từ survey answers và Places API data
 */
function analyzeShaChiFactors(hasShaChiList = [], nearbyFeatures = []) {
  const shaChi = [];
  let shaScore = 0;

  const rules = [
    {
      key: 'road_crash_center',
      score: -25,
      label: 'Thương Sát — Đường Đâm Thẳng',
      desc: 'Đường đâm thẳng vào mảnh đất tạo luồng sát khí lưu thông nhanh, gây bất an, tai họa. Bắt buộc phải xây tường/cổng lệch, trồng hàng cây dày để phá thế đường đâm.',
      remedy: ['Xây tường chắn chắc chắn tại điểm đối diện', 'Trồng hàng cây cao dày phía đường đâm', 'Đặt cổng chính lệch khỏi trục đường'],
    },
    {
      key: 'cemetery_nearby',
      score: -20,
      label: 'Âm Khí — Nghĩa Trang Gần',
      desc: 'Nghĩa trang trong bán kính 200m phát âm khí nặng, ảnh hưởng sức khỏe và tinh thần người ở. Cần hóa giải bằng cây xanh dày và vật phẩm dương khí.',
      remedy: ['Trồng hàng cây xanh dày theo hướng nghĩa trang', 'Đặt tường hoặc hàng rào cao về phía đó', 'Đặt đèn chiếu sáng liên tục phía tiếp giáp'],
    },
    {
      key: 'power_substation',
      score: -15,
      label: 'Điện Từ Trường — Trạm Biến Thế',
      desc: 'Trạm biến thế cao thế trong 100m tạo điện từ trường ảnh hưởng sức khỏe lâu dài. Không nên xây phòng ngủ ở phía tiếp giáp.',
      remedy: ['Không bố trí phòng ngủ về phía trạm biến thế', 'Trồng cây xanh lọc điện từ'],
    },
    {
      key: 'temple_nearby',
      score: -10,
      label: 'Cận Thần — Đền Miếu Gần',
      desc: 'Đền miếu gần phát năng lượng âm linh phức tạp. Người không có căn duyên dễ bị ảnh hưởng tâm lý, giấc ngủ.',
      remedy: ['Cần xem xét thêm về loại đền/chùa và hướng', 'Trồng cây che chắn nếu đền quay hướng về đất'],
    },
    {
      key: 'hospital_nearby',
      score: -10,
      label: 'Bệnh Khí — Bệnh Viện Gần',
      desc: 'Bệnh viện trong 300m mang khí bệnh tật, u ám. Ảnh hưởng sức khỏe và tâm lý người ở lâu dài.',
      remedy: ['Trồng cây xanh tạo lớp cách ly', 'Chú trọng ánh sáng và thông thoáng phía tiếp giáp'],
    },
  ];

  const allFlags = [...hasShaChiList, ...nearbyFeatures.map(f => f.toLowerCase().replace(/\s+/g, '_'))];

  rules.forEach(rule => {
    if (allFlags.some(f => f.includes(rule.key.split('_')[0]))) {
      shaScore += rule.score;
      shaChi.push({ ...rule });
    }
  });

  return { shaScore, shaChi };
}

/**
 * Tính điểm tổng và xếp hạng
 */
function calcTotalScore(baseScore, shapeScore, elevScore, shaScore) {
  const raw = 50 + baseScore + shapeScore + elevScore + shaScore;
  const score = Math.min(100, Math.max(10, raw));
  let grade, gradeColor, gradeLabel;

  if (score >= 80) { grade = 'A'; gradeColor = '#22c55e'; gradeLabel = 'ĐẤT TỐT — Cát Địa'; }
  else if (score >= 65) { grade = 'B'; gradeColor = '#84cc16'; gradeLabel = 'ĐẤT KHÁ — Có Tiềm Năng'; }
  else if (score >= 50) { grade = 'C'; gradeColor = '#f59e0b'; gradeLabel = 'ĐẤT TRUNG BÌNH — Cần Hóa Giải'; }
  else if (score >= 35) { grade = 'D'; gradeColor = '#f97316'; gradeLabel = 'ĐẤT YẾU — Nhiều Vấn Đề'; }
  else { grade = 'F'; gradeColor = '#ef4444'; gradeLabel = 'ĐẤT XẤU — Nên Xem Xét Lại'; }

  return { score, grade, gradeColor, gradeLabel };
}

/**
 * Entry point — phân tích đầy đủ
 */
function analyzeLandGeometry(data) {
  const {
    polygon,
    heading,
    elevationGrid,
    hasShaChi = [],
    nearbyFeatures = [],
    surveyAnswers = {},
  } = data;

  const geometry = classifyLandShape(polygon, heading);
  const elevation = elevationGrid ? analyzeElevation(elevationGrid) : { elevScore: 0, patterns: [] };
  const shaChi   = analyzeShaChiFactors(hasShaChi, nearbyFeatures);

  // Base score từ survey answers
  let baseScore = 0;
  if (surveyAnswers.backsideFeature === 'high_ground_mountain') baseScore += 20;
  if (surveyAnswers.backsideFeature === 'low_ground_water')     baseScore -= 20;
  if (surveyAnswers.frontsideFeature === 'open_space_road')     baseScore += 10;
  if (surveyAnswers.mingTangClear)                              baseScore += 5;
  if (surveyAnswers.waterFlowDirection === 'flows_toward_land') baseScore += 10;
  if (surveyAnswers.waterFlowDirection === 'flows_away')        baseScore -= 10;

  const total = calcTotalScore(baseScore, geometry.shapeScore, elevation.elevScore, shaChi.shaScore);

  return {
    ...total,
    geometry,
    elevationPatterns: elevation.patterns,
    shaChiFactors: shaChi.shaChi,
    rawScores: {
      base: baseScore,
      shape: geometry.shapeScore,
      elevation: elevation.elevScore,
      shaChi: shaChi.shaScore,
    },
  };
}

module.exports = {
  analyzeLandGeometry,
  calcArea,
  calcPerimeter,
  haversine,
};
