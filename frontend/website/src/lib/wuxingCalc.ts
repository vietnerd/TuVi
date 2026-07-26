export interface WuXingData {
  canChi: string;      // e.g. "Ất Hợi"
  element: "Kim" | "Mộc" | "Thủy" | "Hỏa" | "Thổ";
  napAm: string;       // e.g. "Sơn Đầu Hỏa"
  colorClass: string;  // Tailwind styles
  badgeStyle: string;  // Tailwind visual badge style
  textColor: string;   // Tailwind text color
  soundMeaning: string;// Traditional meaning of Nap Am
  character: string;   // Personality traits
  luckyColors: string[];
  luckyNumbers: number[];
  harmonious: string;  // Tương sinh
  clashing: string;    // Tương khắc
}

// 60-year cycle metadata mapping back to 1984 (Giáp Tý)
const CYCLIC_DATA: {
  canChi: string;
  element: "Kim" | "Mộc" | "Thủy" | "Hỏa" | "Thổ";
  napAm: string;
  soundMeaning: string;
  character: string;
  luckyColors: string[];
  luckyNumbers: number[];
  harmonious: string;
  clashing: string;
}[] = [
  {
    canChi: "Giáp Tý",
    element: "Kim",
    napAm: "Hải Trung Kim",
    soundMeaning: "Vàng dưới lòng biển sâu",
    character: "Kín đáo, thâm trầm, lưu giữ hoài bão lớn nhưng ít bộc lộ ra ngoài.",
    luckyColors: ["Trắng", "Xám", "Vàng", "Nâu"],
    luckyNumbers: [4, 9, 2, 8],
    harmonious: "Thổ (Thổ sinh Kim), Thủy (Kim sinh Thủy)",
    clashing: "Hỏa (Hỏa khắc Kim), Mộc (Kim khắc Mộc)"
  },
  {
    canChi: "Ất Sửu",
    element: "Kim",
    napAm: "Hải Trung Kim",
    soundMeaning: "Vàng dưới lòng biển sâu",
    character: "Kiên nhẫn, điềm tĩnh, có sức chịu đựng phi thường, trung thành và đáng tin cậy.",
    luckyColors: ["Bạc", "Trắng", "Vàng Đất"],
    luckyNumbers: [5, 0, 4, 9],
    harmonious: "Thổ, Thủy",
    clashing: "Hỏa, Mộc"
  },
  {
    canChi: "Bính Dần",
    element: "Hỏa",
    napAm: "Lư Trung Hỏa",
    soundMeaning: "Lửa trong lò luyện đan",
    character: "Nhiệt huyết, mạnh mẽ, tiên phong, ý chí bùng cháy mãnh liệt và đầy kiêu hãnh.",
    luckyColors: ["Đỏ", "Hồng", "Xanh Lá Gia Bảo"],
    luckyNumbers: [3, 8, 1, 6],
    harmonious: "Mộc (Mộc sinh Hỏa), Thổ (Hỏa sinh Thổ)",
    clashing: "Thủy (Thủy khắc Hỏa), Kim (Hỏa khắc Kim)"
  },
  {
    canChi: "Đinh Mão",
    element: "Hỏa",
    napAm: "Lư Trung Hỏa",
    soundMeaning: "Lửa trong lò luyện đan",
    character: "Nhạy cảm, ôn hòa bên ngoài đầy nhiệt lượng bên trong, mưu lược sâu sắc.",
    luckyColors: ["Đỏ", "Tím", "Xanh Lá"],
    luckyNumbers: [2, 7, 3, 8],
    harmonious: "Mộc, Thổ",
    clashing: "Thủy, Kim"
  },
  {
    canChi: "Mậu Thìn",
    element: "Mộc",
    napAm: "Đại Lâm Mộc",
    soundMeaning: "Gỗ rừng già cổ thụ",
    character: "Uy nghiêm, nhân hậu, luôn che chở bao bọc cho người xung quanh, tâm tính quảng đại.",
    luckyColors: ["Xanh Lá", "Xanh Lam", "Đen"],
    luckyNumbers: [3, 8, 1, 6],
    harmonious: "Thủy (Thủy sinh Mộc), Hỏa (Mộc sinh Hỏa)",
    clashing: "Kim (Kim khắc Mộc), Thổ (Mộc khắc Thổ)"
  },
  {
    canChi: "Kỷ Tỵ",
    element: "Mộc",
    napAm: "Đại Lâm Mộc",
    soundMeaning: "Gỗ rừng già cổ thụ",
    character: "Sắc sảo, bền bỉ, uyển chuyển, khả năng thích ứng cao trước những sóng gió cuộc đời.",
    luckyColors: ["Xanh Lục", "Xanh Đen", "Lục Bảo"],
    luckyNumbers: [4, 9, 3, 8],
    harmonious: "Thủy, Hỏa",
    clashing: "Kim, Thổ"
  },
  {
    canChi: "Canh Ngọ",
    element: "Thổ",
    napAm: "Lộ Bàng Thổ",
    soundMeaning: "Đất dọc đường đi",
    character: "Ngay thẳng, thực tế, kiên định với mục tiêu sống, đáng tin và sống có kỷ luật.",
    luckyColors: ["Vàng Đất", "Nâu", "Hồng", "Đỏ"],
    luckyNumbers: [5, 0, 2, 7],
    harmonious: "Hỏa (Hỏa sinh Thổ), Kim (Thổ sinh Kim)",
    clashing: "Mộc (Mộc khắc Thổ), Thủy (Thổ khắc Thủy)"
  },
  {
    canChi: "Tân Mùi",
    element: "Thổ",
    napAm: "Lộ Bàng Thổ",
    soundMeaning: "Đất dọc đường đi",
    character: "Nhã nhặn, kiên trì, trọng tình nghĩa, thích sự ổn định hòa hợp trong tập thể.",
    luckyColors: ["Nâu Đất", "Cam Nhạt", "Vàng"],
    luckyNumbers: [0, 5, 1, 6],
    harmonious: "Hỏa, Kim",
    clashing: "Mộc, Thủy"
  },
  {
    canChi: "Nhâm Thân",
    element: "Kim",
    napAm: "Kiếm Phong Kim",
    soundMeaning: "Vàng trên mũi kiếm oai dũng",
    character: "Quả cảm, sắc bén, quyết đoán, mang khí chất người lãnh đạo và khát khao công lý.",
    luckyColors: ["Trắng Ánh Kim", "Xám Thép", "Nâu Sẫm"],
    luckyNumbers: [4, 9, 5, 0],
    harmonious: "Thổ, Thủy",
    clashing: "Hỏa, Mộc"
  },
  {
    canChi: "Quý Dậu",
    element: "Kim",
    napAm: "Kiếm Phong Kim",
    soundMeaning: "Vàng trên mũi kiếm oai dũng",
    character: "Năng động, thẳng thắn, trí tuệ sắc sảo, yêu cầu sự chính xác cao độ trong cuộc sống.",
    luckyColors: ["Trắng", "Bạc", "Vàng"],
    luckyNumbers: [1, 9, 4, 8],
    harmonious: "Thổ, Thủy",
    clashing: "Hỏa, Mộc"
  },
  {
    canChi: "Giáp Tuất",
    element: "Hỏa",
    napAm: "Sơn Đầu Hỏa",
    soundMeaning: "Lửa trên đỉnh núi thiêng",
    character: "Mạnh mẽ, bộc trực, tấm lòng chính nghĩa, cháy hết mình vì lý tưởng cao đẹp.",
    luckyColors: ["Đỏ Thẫm", "Xanh Lá", "Cam"],
    luckyNumbers: [2, 7, 3, 8],
    harmonious: "Mộc, Thổ",
    clashing: "Thủy, Kim"
  },
  {
    canChi: "Ất Hợi",
    element: "Hỏa",
    napAm: "Sơn Đầu Hỏa",
    soundMeaning: "Lửa trên đỉnh núi thiêng",
    character: "Từ bi, bao dung, giàu lòng trắc ẩn, tiềm ẩn năng lượng sáng tạo tinh thần to lớn.",
    luckyColors: ["Đỏ", "Tím", "Xanh Ngọc"],
    luckyNumbers: [3, 8, 2, 7],
    harmonious: "Mộc, Thổ",
    clashing: "Thủy, Kim"
  },
  {
    canChi: "Bính Tý",
    element: "Thủy",
    napAm: "Giản Hạ Thủy",
    soundMeaning: "Nước khe suối nhỏ rì rào",
    character: "Nội tâm, sâu sắc, uyển chuyển, thông minh và nhạy bén với sự dịch chuyển thời cuộc.",
    luckyColors: ["Đen", "Xanh Dương", "Trắng", "Bạc"],
    luckyNumbers: [1, 6, 4, 9],
    harmonious: "Kim (Kim sinh Thủy), Mộc (Thủy sinh Mộc)",
    clashing: "Thổ (Thổ khắc Thủy), Hỏa (Thủy khắc Hỏa)"
  },
  {
    canChi: "Đinh Sửu",
    element: "Thủy",
    napAm: "Giản Hạ Thủy",
    soundMeaning: "Nước khe suối nhỏ rì rào",
    character: "Am tường, cẩn mật, kiên nhẫn, làm việc có tổ chức và có tài mưu lược ngầm.",
    luckyColors: ["Xanh Biển Gia Khí", "Ghi Nhạt", "Trắng"],
    luckyNumbers: [0, 5, 1, 6],
    harmonious: "Kim, Mộc",
    clashing: "Thổ, Hỏa"
  },
  {
    canChi: "Mậu Dần",
    element: "Thổ",
    napAm: "Thành Đầu Thổ",
    soundMeaning: "Đất đắp thành lũy kiên cố",
    character: "Uy tín, can trường, là điểm tựa đáng tin cậy giữ kỷ cương đại cục hưng vượng.",
    luckyColors: ["Vàng hoàng thổ", "Nâu", "Đỏ lửa"],
    luckyNumbers: [5, 0, 2, 7],
    harmonious: "Hỏa, Kim",
    clashing: "Mộc, Thủy"
  },
  {
    canChi: "Kỷ Mão",
    element: "Thổ",
    napAm: "Thành Đầu Thổ",
    soundMeaning: "Đất đắp thành lũy kiên cố",
    character: "Chu đáo, an tĩnh, luôn tính toán thấu đáo trước khi hứa hẹn hay hành động.",
    luckyColors: ["Cát Đất", "Nâu Đậm", "Tím hoàng hôn"],
    luckyNumbers: [1, 6, 5, 0],
    harmonious: "Hỏa, Kim",
    clashing: "Mộc, Thủy"
  },
  {
    canChi: "Canh Thìn",
    element: "Kim",
    napAm: "Bạch Lạp Kim",
    soundMeaning: "Vàng trong sáp ong nóng chảy",
    character: "Tinh khiết, cởi mở, chân thật, giàu cảm xúc và tâm hồn nghệ sĩ lãng mạn.",
    luckyColors: ["Trắng tinh khôi", "Vàng chanh", "Xám nhạt"],
    luckyNumbers: [4, 9, 5, 1],
    harmonious: "Thổ, Thủy",
    clashing: "Hỏa, Mộc"
  },
  {
    canChi: "Tân Tỵ",
    element: "Kim",
    napAm: "Bạch Lạp Kim",
    soundMeaning: "Vàng trong sáp ong nóng chảy",
    character: "Nhạy cảm, có trực giác tâm linh cao, giao thiệp khôn khéo và có mưu sự tế nhị.",
    luckyColors: ["Trắng", "Bạc", "Nâu cát"],
    luckyNumbers: [3, 8, 4, 9],
    harmonious: "Thổ, Thủy",
    clashing: "Hỏa, Mộc"
  },
  {
    canChi: "Nhâm Ngọ",
    element: "Mộc",
    napAm: "Dương Liễu Mộc",
    soundMeaning: "Gỗ cây dương liễu mềm mại",
    character: "Ôn hòa, uyển chuyển, tinh tế, giàu tình cảm và cực kỳ nhạy bén nghệ thuật.",
    luckyColors: ["Xanh lục bảo", "Xanh lam thanh khiết", "Đen"],
    luckyNumbers: [1, 6, 3, 8],
    harmonious: "Thủy, Hỏa",
    clashing: "Kim, Thổ"
  },
  {
    canChi: "Quý Mùi",
    element: "Mộc",
    napAm: "Dương Liễu Mộc",
    soundMeaning: "Gỗ cây dương liễu mềm mại",
    character: "Thanh lịch, thích sự yên tĩnh, giàu lòng vị tha và say mê cái đẹp cổ kính.",
    luckyColors: ["Xanh úa", "Xanh cổ vịt", "Xanh Đen"],
    luckyNumbers: [2, 7, 1, 6],
    harmonious: "Thủy, Hỏa",
    clashing: "Kim, Thổ"
  },
  {
    canChi: "Giáp Thân",
    element: "Thủy",
    napAm: "Tuyền Trung Thủy",
    soundMeaning: "Nước chảy giữa dòng suối mát",
    character: "Hào sảng, dồi dào sức sống, ham học hỏi và thích dấn thân thám hiểm tri thức.",
    luckyColors: ["Xanh dương", "Đen tuyền", "Trắng sứ"],
    luckyNumbers: [4, 9, 1, 6],
    harmonious: "Kim, Mộc",
    clashing: "Thổ, Hỏa"
  },
  {
    canChi: "Ất Dậu",
    element: "Thủy",
    napAm: "Tuyền Trung Thủy",
    soundMeaning: "Nước chảy giữa dòng suối mát",
    character: "Thời thượng, sắc sảo, thích chia sẻ đồng cảm nhân gian và có mưu sự tốt đẹp.",
    luckyColors: ["Xanh nước biển", "Xám ghi", "Bạc"],
    luckyNumbers: [5, 0, 1, 6],
    harmonious: "Kim, Mộc",
    clashing: "Thổ, Hỏa"
  },
  {
    canChi: "Bính Tuất",
    element: "Thổ",
    napAm: "Ốc Thượng Thổ",
    soundMeaning: "Đất ngói lợp mái nhà",
    character: "Trung trực, kỷ luật tốt, gánh vác trách nhiệm bảo vệ mái ấm gia đạo bền bỉ.",
    luckyColors: ["Nâu rêu", "Vàng hoàng yến", "Hồng đất"],
    luckyNumbers: [2, 7, 5, 0],
    harmonious: "Hỏa, Kim",
    clashing: "Mộc, Thủy"
  },
  {
    canChi: "Đinh Hợi",
    element: "Thổ",
    napAm: "Ốc Thượng Thổ",
    soundMeaning: "Đất ngói lợp mái nhà",
    character: "Lương thiện, ấm áp, thầm lặng cống hiến cho xã hội mà không màng danh lợi.",
    luckyColors: ["Nâu đất", "Đỏ cam", "Vàng mật ong"],
    luckyNumbers: [3, 8, 5, 0],
    harmonious: "Hỏa, Kim",
    clashing: "Mộc, Thủy"
  },
  {
    canChi: "Mậu Tý",
    element: "Hỏa",
    napAm: "Tích Lịch Hỏa",
    soundMeaning: "Lửa từ sấm sét sấm giật",
    character: "Ngoại vang, trực tính, oai vệ, phản ứng nhanh chớp nhoáng và đầy uy dũng.",
    luckyColors: ["Đỏ lôi hỏa", "Xanh lục sơn lâm", "Cam"],
    luckyNumbers: [2, 7, 1, 6],
    harmonious: "Mộc, Thổ",
    clashing: "Thủy, Kim"
  },
  {
    canChi: "Kỷ Sửu",
    element: "Hỏa",
    napAm: "Tích Lịch Hỏa",
    soundMeaning: "Lửa từ sấm sét sấm giật",
    character: "Táo bạo, quả quyết dũng mãnh, đầy hoài bão phá vỡ mọi cản trở phong ấn.",
    luckyColors: ["Phớt hồng", "Xanh chuối", "Đỏ mận"],
    luckyNumbers: [3, 8, 2, 7],
    harmonious: "Mộc, Thổ",
    clashing: "Thủy, Kim"
  },
  {
    canChi: "Canh Dần",
    element: "Mộc",
    napAm: "Tùng Bách Mộc",
    soundMeaning: "Gỗ cây tùng bách ngàn năm",
    character: "Kiên tài, thọ chí, không chịu khuất phục trước nghịch cảnh sương tuyết cuộc đời.",
    luckyColors: ["Xanh lá đại ngàn", "Xanh dương thẫm", "Đen"],
    luckyNumbers: [1, 6, 3, 8],
    harmonious: "Thủy, Hỏa",
    clashing: "Kim, Thổ"
  },
  {
    canChi: "Tân Mão",
    element: "Mộc",
    napAm: "Tùng Bách Mộc",
    soundMeaning: "Gỗ cây tùng bách ngàn năm",
    character: "Tự chủ, thanh khiết, chí hướng tôn quý, luôn giữ phẩm cách cao quý trong sạch.",
    luckyColors: ["Xanh nõn chuối", "Xanh nước biển", "Trầm hương"],
    luckyNumbers: [2, 7, 3, 8],
    harmonious: "Thủy, Hỏa",
    clashing: "Kim, Thổ"
  },
  {
    canChi: "Nhâm Thìn",
    element: "Thủy",
    napAm: "Trường Lưu Thủy",
    soundMeaning: "Nước sông dài chảy cuồn cuộn",
    character: "Khoáng đạt, mưu trí viễn vọng, năng lượng dồi dào không bao giờ vơi cạn.",
    luckyColors: ["Xanh thẳm", "Trắng tinh", "Ghi xám"],
    luckyNumbers: [4, 9, 1, 6],
    harmonious: "Kim, Mộc",
    clashing: "Thổ, Hỏa"
  },
  {
    canChi: "Quý Tỵ",
    element: "Thủy",
    napAm: "Trường Lưu Thủy",
    soundMeaning: "Nước sông dài chảy cuồn cuộn",
    character: "Khéo léo, bền bỉ mưu lược, kiên trì theo đuổi ước vọng sâu xa nhất tự ngàn xưa.",
    luckyColors: ["Đen ngọc", "Bạc sương", "Xanh lam"],
    luckyNumbers: [5, 0, 1, 6],
    harmonious: "Kim, Mộc",
    clashing: "Thổ, Hỏa"
  },
  {
    canChi: "Giáp Ngọ",
    element: "Kim",
    napAm: "Sa Trung Kim",
    soundMeaning: "Vàng lẫn trong cát bụi sa mạc",
    character: "Kiêu hãnh ẩn mình, mài giũa tài năng âm thầm chờ thời thế rực rỡ tỏa quang.",
    luckyColors: ["Vàng hoàng kim", "Trắng", "Nâu cát dã"],
    luckyNumbers: [4, 9, 2, 7],
    harmonious: "Thổ, Thủy",
    clashing: "Hỏa, Mộc"
  },
  {
    canChi: "Ất Mùi",
    element: "Kim",
    napAm: "Sa Trung Kim",
    soundMeaning: "Vàng lẫn trong cát bụi sa mạc",
    character: "Tố chất cao quý thanh tao, tính cách khiêm nhường nhưng vô cùng bản lĩnh chân cứng.",
    luckyColors: ["Vàng", "Ghi mờ", "Trắng", "Nâu đất"],
    luckyNumbers: [3, 8, 4, 9],
    harmonious: "Thổ, Thủy",
    clashing: "Hỏa, Mộc"
  },
  {
    canChi: "Bính Thân",
    element: "Hỏa",
    napAm: "Sơn Hạ Hỏa",
    soundMeaning: "Lửa dưới chân đồi chân núi",
    character: "Hòa nhã, sáng tạo, thực tế, luôn tìm giải pháp thiết thực hỗ trợ quần chúng.",
    luckyColors: ["Đỏ tía", "Xanh ngọc", "Vàng cam"],
    luckyNumbers: [1, 6, 2, 7],
    harmonious: "Mộc, Thổ",
    clashing: "Thủy, Kim"
  },
  {
    canChi: "Đinh Dậu",
    element: "Hỏa",
    napAm: "Sơn Hạ Hỏa",
    soundMeaning: "Lửa dưới chân đồi chân núi",
    character: "Tỉ mỉ, nghệ thuật, khát khao hòa hợp gia đạo thanh bình, tinh tâm hướng phật.",
    luckyColors: ["Đỏ cam", "Xanh lá mạ", "Tím nhạt"],
    luckyNumbers: [2, 7, 2, 7],
    harmonious: "Mộc, Thổ",
    clashing: "Thủy, Kim"
  },
  {
    canChi: "Mậu Tuất",
    element: "Mộc",
    napAm: "Bình Địa Mộc",
    soundMeaning: "Cây đồng bằng bình nguyên tốt tươi",
    character: "Thân thiện, chan hòa, dễ mến, hướng ngoại hăng hái xây dựng cộng đồng đầm ấm.",
    luckyColors: ["Xanh lục nhạt", "Xanh dương cổ vịt", "Đen"],
    luckyNumbers: [3, 8, 1, 6],
    harmonious: "Thủy, Hỏa",
    clashing: "Kim, Thổ"
  },
  {
    canChi: "Kỷ Hợi",
    element: "Mộc",
    napAm: "Bình Địa Mộc",
    soundMeaning: "Cây đồng bằng bình nguyên tốt tươi",
    character: "Khoan dung, quý phái, chân thành rộng rãi, luôn yêu chuộng nền thái bình diệu kỳ.",
    luckyColors: ["Xanh lá rêu", "Xanh đen", "Xanh lam nước"],
    luckyNumbers: [4, 9, 3, 8],
    harmonious: "Thủy, Hỏa",
    clashing: "Kim, Thổ"
  },
  {
    canChi: "Canh Tý",
    element: "Thổ",
    napAm: "Bích Thượng Thổ",
    soundMeaning: "Đất trên bức tường vững chãi",
    character: "Kiên trung, mẫn tiệp, bảo thủ quý báu, nguyên tắc sống chuẩn mực gìn giữ an ninh.",
    luckyColors: ["Vàng thổ", "Nâu gạch", "Đỏ đô"],
    luckyNumbers: [5, 0, 4, 9],
    harmonious: "Hỏa, Kim",
    clashing: "Mộc, Thủy"
  },
  {
    canChi: "Tân Sửu",
    element: "Thổ",
    napAm: "Bích Thượng Thổ",
    soundMeaning: "Đất trên bức tường vững chãi",
    character: "Cần cù nỗ lực, trọng chữ tín bách cốt trung kiên, giữ oai danh thầm lặng đáng kính.",
    luckyColors: ["Nâu óc chó", "Cam gạch", "Trắng xám"],
    luckyNumbers: [1, 6, 5, 0],
    harmonious: "Hỏa, Kim",
    clashing: "Mộc, Thủy"
  },
  {
    canChi: "Nhâm Dần",
    element: "Kim",
    napAm: "Kim Bạch Kim",
    soundMeaning: "Lượng vàng nguyên khối lóng lánh",
    character: "Tôn quý, oai nghiêm, khí phách phi phàm siêu việt, yêu chuộng danh vọng thanh khiết.",
    luckyColors: ["Trắng kim loại", "Bạc bóng", "Vàng rực"],
    luckyNumbers: [4, 9, 1, 6],
    harmonious: "Thổ, Thủy",
    clashing: "Hỏa, Mộc"
  },
  {
    canChi: "Quý Mão",
    element: "Kim",
    napAm: "Kim Bạch Kim",
    soundMeaning: "Lượng vàng nguyên khối lóng lánh",
    character: "Tao nhã tột độ, mưu cầu hoàn mỹ mẫn tuệ cát tường, trực giác nghệ thuật tinh khôi.",
    luckyColors: ["Bạc ngọc", "Xám platinum", "Nâu hạt dẻ"],
    luckyNumbers: [5, 0, 4, 9],
    harmonious: "Thổ, Thủy",
    clashing: "Hỏa, Mộc"
  },
  {
    canChi: "Giáp Thìn",
    element: "Hỏa",
    napAm: "Phúc Đăng Hỏa",
    soundMeaning: "Lửa ngọn đèn dầu ấm áp",
    character: "Thông thái, ấm áp, soi đường chỉ lối tháo gỡ u tối cho mọi người xung quanh.",
    luckyColors: ["Vàng cam dại", "Đỏ son", "Xanh măng non"],
    luckyNumbers: [2, 7, 3, 8],
    harmonious: "Mộc, Thổ",
    clashing: "Thủy, Kim"
  },
  {
    canChi: "Ất Tỵ",
    element: "Hỏa",
    napAm: "Phúc Đăng Hỏa",
    soundMeaning: "Lửa ngọn đèn dầu ấm áp",
    character: "Sâu sắc tế nhị, bền bỉ tinh anh, có óc quan sát thấu đáo ẩn tàng đại chí.",
    luckyColors: ["Đỏ lựu", "Xanh ngọc bích", "Tím cẩm quỳ"],
    luckyNumbers: [3, 8, 2, 7],
    harmonious: "Mộc, Thổ",
    clashing: "Thủy, Kim"
  },
  {
    canChi: "Bính Ngọ",
    element: "Thủy",
    napAm: "Thiên Hà Thủy",
    soundMeaning: "Nước mưa sa đổ từ trời cao",
    character: "Rộng rãi hăng hái, chính trực tự do bao la, dồi dào lòng vị tha mát lành vạn dã.",
    luckyColors: ["Xanh lam", "Trắng", "Đen chu kỳ"],
    luckyNumbers: [1, 6, 2, 7],
    harmonious: "Kim, Mộc",
    clashing: "Thổ, Hỏa"
  },
  {
    canChi: "Đinh Mùi",
    element: "Thủy",
    napAm: "Thiên Hà Thủy",
    soundMeaning: "Nước mưa sa đổ từ trời cao",
    character: "Từ tâm, nhã nhặn diệu kỳ, tưới mát an vui xoa dịu nghịch cảnh xã hội khốn cùng.",
    luckyColors: ["Xanh cổ vịt", "Xám ngọc trai", "Đen lấp lánh"],
    luckyNumbers: [0, 5, 1, 6],
    harmonious: "Kim, Mộc",
    clashing: "Thổ, Hỏa"
  },
  {
    canChi: "Mậu Thân",
    element: "Thổ",
    napAm: "Đại Trạch Thổ",
    soundMeaning: "Đất đầm lầy hồ lớn trù phú",
    character: "Thực tế, hỷ xả quảng tâm, khả năng thu hút và đoàn kết vạn người nương tựa.",
    luckyColors: ["Vàng đất cát", "Cà phê", "Đỏ cam thổ"],
    luckyNumbers: [5, 0, 4, 9],
    harmonious: "Hỏa, Kim",
    clashing: "Mộc, Thủy"
  },
  {
    canChi: "Kỷ Dậu",
    element: "Thổ",
    napAm: "Đại Trạch Thổ",
    soundMeaning: "Đất đầm lầy hồ lớn trù phú",
    character: "Bác học tỉ mỉ, mẫn tiệp lo liệu, tâm tính bao dung dưỡng dục vạn vật đâm chồi.",
    luckyColors: ["Nâu trầm", "Vàng mật", "Hồng phấn"],
    luckyNumbers: [1, 6, 5, 0],
    harmonious: "Hỏa, Kim",
    clashing: "Mộc, Thủy"
  },
  {
    canChi: "Canh Tuất",
    element: "Kim",
    napAm: "Thhoa Xuyến Kim",
    soundMeaning: "Vàng trang sức trăm ngọc tôn quý",
    character: "Tinh xảo, lộng lẫy, có lòng kiêu hãnh cao quý, am tường thời trang thẩm mỹ thượng lưu.",
    luckyColors: ["Bạc tinh luyện", "Trắng ngà", "Vàng vương vương"],
    luckyNumbers: [4, 9, 3, 8],
    harmonious: "Thổ, Thủy",
    clashing: "Hỏa, Mộc"
  },
  {
    canChi: "Tân Hợi",
    element: "Kim",
    napAm: "Thoa Xuyến Kim",
    soundMeaning: "Vàng trang sức trăm ngọc tôn quý",
    character: "Lộng lẫy thanh nhã, thấu nhân tâm cảm, luôn trân quý giữ gìn phẩm tính chân như thượng vị.",
    luckyColors: ["Trắng tuyết", "Xám ngọc", "Nâu sáng"],
    luckyNumbers: [3, 8, 4, 9],
    harmonious: "Thổ, Thủy",
    clashing: "Hỏa, Mộc"
  },
  {
    canChi: "Nhâm Tý",
    element: "Mộc",
    napAm: "Tang Đố Mộc",
    soundMeaning: "Gỗ cây dâu tằm hữu dụng",
    character: "Hiền hòa, tận tụy mưu sự vì mọi người, tấm gương hy sinh cống hiến âm thầm bền dã.",
    luckyColors: ["Xanh lá", "Xanh đen sâu", "Xanh mòng két"],
    luckyNumbers: [1, 6, 3, 8],
    harmonious: "Thủy, Hỏa",
    clashing: "Kim, Thổ"
  },
  {
    canChi: "Quý Sửu",
    element: "Mộc",
    napAm: "Tang Đố Mộc",
    soundMeaning: "Gỗ cây dâu tằm hữu dụng",
    character: "Kiên định chịu thương kiên trì, thầm lặng xây dựng cuộc sống thanh thản vô ưu tự tại.",
    luckyColors: ["Xanh lục trầm", "Xanh hải quân", "Đen"],
    luckyNumbers: [2, 7, 1, 6],
    harmonious: "Thủy, Hỏa",
    clashing: "Kim, Thổ"
  },
  {
    canChi: "Giáp Dần",
    element: "Thủy",
    napAm: "Đại Khê Thủy",
    soundMeaning: "Nước khe suối lớn cuồn cuộn",
    character: "Hùng cường oai dũng, khát vọng tự do khai phóng không cam tâm luồn cúi quy phục.",
    luckyColors: ["Xanh biển đại dương", "Trắng ngọc", "Bạc"],
    luckyNumbers: [4, 9, 1, 6],
    harmonious: "Kim, Mộc",
    clashing: "Thổ, Hỏa"
  },
  {
    canChi: "Ất Mão",
    element: "Thủy",
    napAm: "Đại Khê Thủy",
    soundMeaning: "Nước khe suối lớn cuồn cuộn",
    character: "Linh động tự nhiên, tư duy thông tuệ mát mẻ lạt hòa, mưu sự đại thành một thuở.",
    luckyColors: ["Xanh lục lam", "Ghi mờ", "Trắng tinh khôi"],
    luckyNumbers: [5, 0, 1, 6],
    harmonious: "Kim, Mộc",
    clashing: "Thổ, Hỏa"
  },
  {
    canChi: "Bính Thìn",
    element: "Thổ",
    napAm: "Sa Trung Thổ",
    soundMeaning: "Đất phù sa cát tơi xốp trù phú",
    character: "Khoáng đạt phóng khoáng, thích thấu triệt triết học huyền cơ tự tại.",
    luckyColors: ["Vàng đất phù sa", "Đỏ mận", "Nâu thẫm"],
    luckyNumbers: [2, 7, 5, 0],
    harmonious: "Hỏa, Kim",
    clashing: "Mộc, Thủy"
  },
  {
    canChi: "Đinh Tỵ",
    element: "Thổ",
    napAm: "Sa Trung Thổ",
    soundMeaning: "Đất phù sa cát tơi xốp trù phú",
    character: "Cẩn thận mẫn tuệ bách công, có mưu lược kinh doanh thương trường bền dã thắng lợi.",
    luckyColors: ["Vàng thổ cát", "Tím hoàng cung", "Nâu"],
    luckyNumbers: [3, 8, 5, 0],
    harmonious: "Hỏa, Kim",
    clashing: "Mộc, Thủy"
  },
  {
    canChi: "Mậu Ngọ",
    element: "Hỏa",
    napAm: "Thiên Thượng Hỏa",
    soundMeaning: "Lửa vầng thái dương chói lọi",
    character: "Chính đại quang minh, nhiệt huyết rực sáng vĩ đại chiếu rọi muôn phương thế gian.",
    luckyColors: ["Đỏ tía lôi oai", "Xanh mạ", "Cam vinh quang"],
    luckyNumbers: [2, 7, 1, 6],
    harmonious: "Mộc, Thổ",
    clashing: "Thủy, Kim"
  },
  {
    canChi: "Kỷ Mùi",
    element: "Hỏa",
    napAm: "Thiên Thượng Hỏa",
    soundMeaning: "Lửa vầng thái dương chói lọi",
    character: "Bao dung rực rỡ, tấm lòng độ lượng ấm áp sưởi ấm che chở bách gia dòng họ.",
    luckyColors: ["Đỏ", "Hồng phấn", "Xanh lục bảo"],
    luckyNumbers: [3, 8, 2, 7],
    harmonious: "Mộc, Thổ",
    clashing: "Thủy, Kim"
  },
  {
    canChi: "Canh Thân",
    element: "Mộc",
    napAm: "Thạch Lựu Mộc",
    soundMeaning: "Gỗ cây lựu mọc trên đá núi",
    character: "Kiên dũng phi thường bản bản, kết trái ngọt quả lành giữa khô cằn hiểm trở dã sơn.",
    luckyColors: ["Xanh lục rêu", "Xanh biển thẳm", "Đen huyền"],
    luckyNumbers: [1, 6, 3, 8],
    harmonious: "Thủy, Hỏa",
    clashing: "Kim, Thổ"
  },
  {
    canChi: "Tân Dậu",
    element: "Mộc",
    napAm: "Thạch Lựu Mộc",
    soundMeaning: "Gỗ cây lựu mọc trên đá núi",
    character: "Chí hướng cao xa kiêu hãn, bền bỉ mọc bọc bảo kiếm lộc tinh oai nghi vô song.",
    luckyColors: ["Xanh lá nhạt", "Đen ngọc", "Xanh trời bay"],
    luckyNumbers: [2, 7, 3, 8],
    harmonious: "Thủy, Hỏa",
    clashing: "Kim, Thổ"
  },
  {
    canChi: "Nhâm Tuất",
    element: "Thủy",
    napAm: "Đại Hải Thủy",
    soundMeaning: "Nước đại dương bao la khôn lường",
    character: "Tầm vóc vĩ đại kỳ diệu, bao dung dung nạp trăm sông của thế gian, có hoài bão lớn.",
    luckyColors: ["Xanh chàm đại du", "Trắng bạc", "Đen tuyền"],
    luckyNumbers: [4, 9, 1, 6],
    harmonious: "Kim, Mộc",
    clashing: "Thổ, Hỏa"
  },
  {
    canChi: "Quý Hợi",
    element: "Thủy",
    napAm: "Đại Hải Thủy",
    soundMeaning: "Nước đại dương bao la khôn lường",
    character: "Sâu lắng linh động, bách thủy triều bọc tinh thần minh triết an nhiên bao la hòa bình.",
    luckyColors: ["Đen ngọc trai", "Bạc sáng", "Xanh ngọc hải hải"],
    luckyNumbers: [5, 0, 1, 6],
    harmonious: "Kim, Mộc",
    clashing: "Thổ, Hỏa"
  }
];

export function calculateWuXing(birthDateStr: string): WuXingData {
  const birthDate = new Date(birthDateStr || "1995-10-24");
  const year = isNaN(birthDate.getFullYear()) ? 1995 : birthDate.getFullYear();

  // Find index in 60-year cycle relative to 1984 (Giáp Tý)
  let diff = (year - 1984) % 60;
  if (diff < 0) {
    diff += 60;
  }

  const record = CYCLIC_DATA[diff];

  // Specific visual styles for each of the Five Elements
  let colorClass = "";
  let badgeStyle = "";
  let textColor = "";

  switch (record.element) {
    case "Kim":
      colorClass = "from-yellow-200 via-amber-100 to-amber-300";
      badgeStyle = "bg-amber-500/10 text-amber-400 border-amber-500/30";
      textColor = "text-amber-400";
      break;
    case "Mộc":
      colorClass = "from-emerald-300 via-teal-200 to-emerald-400";
      badgeStyle = "bg-emerald-500/10 text-emerald-400 border-emerald-500/30";
      textColor = "text-emerald-400";
      break;
    case "Thủy":
      colorClass = "from-blue-300 via-[#d1f2ff] to-cyan-400";
      badgeStyle = "bg-sky-500/10 text-sky-450 border-sky-500/30";
      textColor = "text-sky-400";
      break;
    case "Hỏa":
      colorClass = "from-rose-400 via-orange-300 to-rose-600";
      badgeStyle = "bg-rose-500/10 text-rose-450 border-rose-500/30";
      textColor = "text-rose-400";
      break;
    case "Thổ":
      colorClass = "from-orange-200 via-yellow-100 to-amber-500";
      badgeStyle = "bg-yellow-600/15 text-amber-500 border-yellow-600/30";
      textColor = "text-amber-500";
      break;
  }

  return {
    ...record,
    colorClass,
    badgeStyle,
    textColor
  };
}
