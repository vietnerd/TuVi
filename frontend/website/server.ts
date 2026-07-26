import express from "express";
import path from "path";
import dotenv from "dotenv";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI, Type } from "@google/genai";

dotenv.config();

const app = express();
const PORT = 3000;

app.use(express.json());

// Initialize Gemini Client lazily or check/log missing key gracefully
let ai: GoogleGenAI | null = null;
const apiKey = process.env.GEMINI_API_KEY;

if (apiKey && apiKey !== "MY_GEMINI_API_KEY") {
  try {
    ai = new GoogleGenAI({
      apiKey: apiKey,
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });
    console.log("Gemini AI Client initialized successfully.");
  } catch (err) {
    console.error("Error initializing Gemini client:", err);
  }
} else {
  console.warn("WARNING: GEMINI_API_KEY is not defined or is placeholder. Will use mock readings if called and key is missing.");
}

// AI Reading endpoint
app.post("/api/readings", async (req, res) => {
  const { cungName, stars, inputData, tone } = req.body;
  if (!cungName) {
    return res.status(400).json({ error: "Tên cung không được để trống" });
  }
  const { name, gender, birthDate, birthTime } = inputData || {};

  // Formulate high-quality deterministic fallback function
  const getFallbackData = () => {
    const toneSuffix = tone === "logical" ? " [Khoa Học & Đời Thường]" : " [Cổ Phong Huyền Học]";
    
    const cungSummaryMap: Record<string, string> = {
      "Mệnh": "Cung Mệnh cốt tủy quyết định thần thái, bản lĩnh gốc và tổng quan thăng trầm đời người.",
      "Phụ Mẫu": "Cung Phụ Mẫu thể hiện phúc âm từ cha mẹ, nâng bước và bảo bọc mệnh chủ thuở ban đầu.",
      "Phúc Đức": "Cung Phúc Đức phản ánh cội nguồn nghiệp quả, phúc phận tâm linh và dòng chảy gia đạo tổ tiên.",
      "Điền Trạch": "Cung Điền Trạch làm rõ lộc điền sản, thềm nhà, đất đai cư ngụ và khả năng lập cơ đồ vững bền.",
      "Quan Lộc": "Cung Quan Lộc soi sáng công danh sự nghiệp, đường quyền thế và sứ mệnh gánh vác việc lớn.",
      "Nô Bộc": "Cung Nô Bộc phản ánh tương tác bạn bè, thuộc cấp đồng hành, quý nhân phò trợ hay tiểu nhân tị hiềm.",
      "Thiên Di": "Cung Thiên Di chỉ lối đường xuôi ngược viễn xứ, xuất hành chinh phục thế giới bên ngoài.",
      "Tật Ách": "Cung Tật Ách ám chỉ thể chất phòng vệ, tai ách hóa giải và khả đề sinh lực vượt lên nghịch cảnh.",
      "Tài Bạch": "Cung Tài Bạch chi phối lộc tài, phương thức kiếm tiền và thói quen thụ hưởng của chân mệnh.",
      "Tử Tức": "Cung Tử Tức biểu thị hậu thế cát tường, lộc con cái nuôi dưỡng và phúc ấm truyền thừa mai sau.",
      "Phu Thê": "Cung Phu Thê hé lộ dung nhan, phẩm hạnh đối tác trăm năm song hành kiến tạo hạnh phúc gia đình.",
      "Huynh Đệ": "Cung Huynh Đệ làm rõ cấu trúc tình thâm anh em chị em, tương trợ tương phùng lúc gian nan."
    };

    const starInterpretations: Record<string, string> = {
      "Tử Vi": "Đế tinh Tử Vi tối tôn tối quý tọa cung đem đến phong thái ung dung tự tại, quyền lực thiên bẩm cùng khả năng hóa giải ách nạn tuyệt vời.",
      "Thiên Phủ": "Chủ tinh Thiên Phủ tựa thủ kho của trời, mang lại phúc điền giàu sang ổn định, bản tính khoan dung ấm áp và mưu sự thong thả bền chí.",
      "Vũ Khúc": "Kinh tài tinh Vũ Khúc chủ về tài lộc hanh thông thực phẩm đầy đủ, rèn đúc cho mệnh lý tư chất cương trực quả cảm, hành xử thiết thực dứt khoát.",
      "Thái Dương": "Cực tinh Thái Dương tựa thái dương chiếu rọi, bộc phát chí hướng quang minh lỗi lạc, mang lại uy phong lẫy lừng và lộc công danh hiển hách.",
      "Thiên Cơ": "Mưu tinh Thiên Cơ tượng trưng cho trí năng tuyệt đỉnh, sự nhanh nhạy thấu đáo, ưa thích tìm hiểu thiên địa huyền cơ cùng những biến chuyển khôn ngoan.",
      "Thiên Đồng": "Phúc diệu Thiên Đồng đúc kết sự ôn hòa hiếu nghĩa, lòng thiện tâm nguyên thủy giúp vượt thoát mọi ranh giới ách nạn hiểm nguy.",
      "Liêm Trinh": "Trinh diệu Liêm Trinh biểu hiện khí phách quật khởi oai phong, bộc trực chính đáng và sự tận tâm sắc bén trước dông bão cuộc đời.",
      "Thái Âm": "Nguyệt diệu Thái Âm mang lộc điền sản phong phú yên ấm mượt mà, rèn giũa trực giác cực nhạy cùng thiên hướng nghệ thuật phong phú.",
      "Tham Lang": "Đào hoa Tham Lang đưa lối cho các cuộc tương ngộ rực rỡ, lộc danh vọng thiên phú và tư duy ngoại giao năng động.",
      "Cự Môn": "Hùng luận Cự Môn chủ về uy quyền ngôn ngữ, lập luận sắc bén và tài thuyết phục lòng người lay chuyển càn khôn.",
      "Thiên Tướng": "Chính ấn Thiên Tướng tượng trưng cho sự khẳng khái, tôn nghiêm nghĩa hiệp, luôn sắm vai người phò trợ kiên trung nâng đỡ đại sự.",
      "Thiên Lương": "Y học cát tinh Thiên Lương đại biểu cho phúc thọ bách niên, thềm nhân ái đôn hậu luôn che chở gieo mầm bình an cứu khổ độ sinh.",
      "Thất Sát": "Hùng anh Thất Sát chủ oai phong kiên cường xông pha bão táp, bản tính độc lập mạnh mẽ dám vạch lối khai hoang cõi bờ mới mẻ.",
      "Phá Quân": "Dũng tinh Phá Quân sở hữu năng lực đột phá nghịch cảnh dứt khoát, dám phá bỏ chướng ngại cũ kỹ để tái sinh một kỷ nguyên hưng vượng."
    };

    const parsedStars = Array.isArray(stars) ? stars : [];
    const mainStarsInPalace = parsedStars.filter(s => starInterpretations[s]);
    const secondaryStarsInPalace = parsedStars.filter(s => !starInterpretations[s]);

    const intro = cungSummaryMap[cungName] || `Cung ${cungName} phản ánh thế đứng ngôi sao chiếu mệnh của bạn tại thiên bàn.`;
    
    let body = "";
    if (mainStarsInPalace.length > 0) {
      body = `Sự tụ hội của ${mainStarsInPalace.join(" và ")} tạo thành thềm năng lượng ưu tú cát tường. ${mainStarsInPalace.map(s => starInterpretations[s]).join(" ")}`;
    } else {
      body = `Đây là cung Vô Chính Diệu khá linh hoạt không bị gò bó bởi thế diệu chủ quản, mở ra cơ hội hấp thụ hoàn hảo các tinh chất từ các phương tam hợp, xung chiếu truyền tới.`;
    }

    if (secondaryStarsInPalace.length > 0) {
      body += ` Kết hợp cùng các sao phụ linh cát tinh dồi dào sức sống như: ${secondaryStarsInPalace.join(", ")}, mệnh cách có thêm sự uyển chuyển oai vệ vượt bậc.`;
    }

    const traits = mainStarsInPalace.concat(secondaryStarsInPalace).slice(0, 3);
    while (traits.length < 3) {
      traits.push("Bản lĩnh thiên địa", "Vũ trụ an lành", "Kiến tạo mệnh số");
    }

    const analysis = `Luận giải chi tiết cung ${cungName} cho bản mệnh hội hữu ${name || "Nặc Danh"} (${gender === "male" ? "Nam Mệnh" : "Nữ Mệnh"}):

${intro}

${body}

Về tổng quan lâu dài, cung ${cungName} của bạn cho thấy các luồng năng lượng vận hành nhịp nhàng tốt đẹp. ${
      tone === "spiritual" 
        ? "Cơ thể và tâm thức của bạn tương thông chặt chẽ với thăng trầm của trời đất, đem đến trực giác dẫn đường và nội lực thâm sâu thấu đạt mọi lẽ vô thường để kiên tâm tiến bước." 
        : "Nếu đánh giá khách quan thực tế, bạn sở hữu tư chất thực tế cùng những công cụ sắc bén nhất để tính toán lộ trình công danh, tài bạch bền bỉ, đón lành tránh dữ một cách thông minh khoa học nhất."
    }`;

    const advice = tone === "spiritual"
      ? "Hãy giữ cho tinh thần luôn tịnh như nước, lấy nhu thắng cương, chăm chỉ vun bồi công đức và tạ ơn sự hộ trì vô hình bước đi bình thản giữa dòng đời vạn biến."
      : "Hãy xây dựng kết hoạch kỷ luật chi tiết, phối hợp đồng đội đáng tin cậy và nắm lấy quyền chủ động điều tiết ngân sách tài chính cũng như quan hệ công việc một cách chủ động.";

    return {
      summary: `${cungName} hỷ xả cát tường, hanh thông tấn tài.${toneSuffix}`,
      traits,
      analysis,
      advice
    };
  };

  // If API Key is missing, provide fallback responses immediately
  if (!ai) {
    console.log("No Gemini AI instance present. Serving beautiful custom Vietnamese astrology fallback dynamic data.");
    return res.json(getFallbackData());
  }

  const toneText = tone === "logical" ? "khoa học, logic, khách quan, định hướng hành động thực tiễn" : "huyền bí, tâm linh cổ học, sâu sắc, ngữ khí cổ phong tinh tế";
  const promptText = `Hãy luận giải cung số trong khoa học Tử Vi vi lượng cổ học dựa trên thông tin sau:
- Họ và tên mệnh chủ: ${name || "Nặc danh"}
- Giới tính: ${gender === "male" ? "Nam" : gender === "female" ? "Nữ" : "Đồng tính/Khác"}
- Ngày sinh Dương Lịch: ${birthDate || "Chưa cung cấp"}
- Giờ sinh: ${birthTime || "Chưa cung cấp"}

Cung số cần luận giải: Cung ${cungName}.
Các sao an tại cung này bao gồm: ${Array.isArray(stars) && stars.length ? stars.join(", ") : "Cơ Bản, Hóa Khoa, Hóa Quyền"}.

Giọng điệu/Phù hợp: ${toneText}.
Yêu cầu luận giải chi tiết, uyên bác, giàu giá trị định hướng sống thực tế và thấu đạt vận mệnh bản thân bằng tiếng Việt.`;

  const systemInstruction = `Bạn là một bậc thầy Tử Vi cổ học và Phong Thủy Á Đông lỗi lạc. 
Luận giải của bạn luôn sắc sảo, huyền bí, nhưng thiết thực và giúp người xem hiểu rõ bản thân cũng như cách cải vận.
Hãy trả về một chuỗi JSON duy nhất định dạng chuẩn khớp chính xác với Schema chỉ định. Tuyệt đối không chứa bất kỳ văn bản tự do hay ký tự thừa nào ngoài khối JSON.`;

  // First Tier Generation (gemini-3.5-flash)
  try {
    const response = await ai.models.generateContent({
      model: "gemini-3.5-flash",
      contents: promptText,
      config: {
        systemInstruction,
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            summary: {
              type: Type.STRING,
              description: "Dòng dẫn dắt ngắn gọn, tinh hoa mang màu sắc huyền diệu hoặc lý trí súc tích về cung mệnh (tối đa 2 câu).",
            },
            traits: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: "3 tag/từ khóa hoặc đặc tính tiêu biểu nhất của cung này dưới dạng dấu phẩy hoặc cụm từ ngắn.",
            },
            analysis: {
              type: Type.STRING,
              description: "Đoạn phân tích sâu sắc, khoa học kết hợp tâm linh chi tiết về sức mạnh và thế đứng của các chòm sao, cát tinh, hung tinh tại cung số (2-3 đoạn văn dài tối thiểu 150 chữ).",
            },
            advice: {
              type: Type.STRING,
              description: "Lời khuyên sáng suốt của bậc thầy định hình hành vi thực tiễn cho mệnh chủ để đón cát tránh hung (tối đa 3 câu).",
            },
          },
          required: ["summary", "traits", "analysis", "advice"],
        },
      },
    });

    const textOutput = response.text?.trim() || "";
    const cleanJson = textOutput.replace(/```json|```/g, "").trim();
    const parsedData = JSON.parse(cleanJson);
    return res.json(parsedData);
  } catch (error35: any) {
    console.warn("gemini-3.5-flash failed or busy. Attempting fallback model gemini-3.1-flash-lite. Error details:", error35.message || error35);
    
    // Second Tier Generation (gemini-3.1-flash-lite)
    try {
      if (!ai) throw new Error("No AI Client");
      const response15 = await ai.models.generateContent({
        model: "gemini-3.1-flash-lite",
        contents: promptText,
        config: {
          systemInstruction,
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              summary: { type: Type.STRING },
              traits: { type: Type.ARRAY, items: { type: Type.STRING } },
              analysis: { type: Type.STRING },
              advice: { type: Type.STRING },
            },
            required: ["summary", "traits", "analysis", "advice"],
          },
        },
      });

      const textOutput15 = response15.text?.trim() || "";
      const cleanJson15 = textOutput15.replace(/```json|```/g, "").trim();
      const parsedData15 = JSON.parse(cleanJson15);
      return res.json(parsedData15);
    } catch (error15: any) {
      console.warn("gemini-3.1-flash-lite fallback failed as well. Error details:", error15.message || error15);
      console.log("Serving high-grade dynamic local astrological synthesis generator as the absolute defense!");
      return res.json(getFallbackData());
    }
  }
});

// Daily Celestial Transit endpoint for personalized transit/forecast
app.post("/api/transit", async (req, res) => {
  const { inputData, currentDate } = req.body;
  const { name, gender, birthDate, birthTime } = inputData || {};
  
  const todayStr = currentDate || new Date().toISOString().split('T')[0];

  const getFallbackTransit = () => {
    // Generates high quality dynamic, date-deterministic astrological prediction index
    const dateNum = todayStr.split('-').reduce((acc: number, val: string) => acc + (parseInt(val, 10) || 0), 0);
    const nameSum = (name || "Thành Nhân").split('').reduce((acc: number, char: string) => acc + char.charCodeAt(0), 0);
    const magicSeed = (dateNum + nameSum) % 100;

    const energies = [
      { theme: "Thái Dương Minh Chiếu", rate: 88, heading: "Hào quang cát tường, hanh thông thế sự" },
      { theme: "Thái Âm Tịnh Tâm", rate: 82, heading: "Trực giác nhạy bén, thiên hướng nội tâm" },
      { theme: "Thiên Đồng Hiếu Hỷ", rate: 92, heading: "Gặp gỡ quý nhân, hỷ xả bình an" },
      { theme: "Vũ Khúc Kinh Tài", rate: 85, heading: "Cơ duyên tiền tài, quyết sách thiết thực" },
      { theme: "Thiên Cơ Diệu Toán", rate: 79, heading: "Khai thông trí tuệ, mưu sự khôn ngoan" },
      { theme: "Thiên Lương Hộ Thể", rate: 90, heading: "Phúc tinh che chở, tai ách hóa giải" },
      { theme: "Thất Sát Kiên Trinh", rate: 65, heading: "Chấn chỉnh kỷ luật, vượt qua ách tắc" },
      { theme: "Phá Quân Tiên Phong", rate: 70, heading: "Khai mở hướng đi mới, rũ bỏ cản trở" }
    ];

    const chosenEnergy = energies[magicSeed % energies.length];
    
    // Custom hourly slots based on date
    const hourSlotsCandidates = [
      ["07:00 - 09:00 (Thìn - Tư Mệnh)", "11:00 - 13:00 (Ngọ - Thanh Long)", "17:00 - 19:05 (Dậu - Minh Đường)"],
      ["05:00 - 07:00 (Mão - Kim Quỹ)", "13:00 - 15:00 (Mùi - Ngọc Đường)", "21:00 - 23:00 (Hợi - Tư Mệnh)"],
      ["09:00 - 11:00 (Tỵ - Kim Đường)", "15:00 - 17:00 (Thân - Thanh Long)", "19:00 - 21:00 (Tuất - Đường Phong)"]
    ];
    const chosenHours = hourSlotsCandidates[magicSeed % hourSlotsCandidates.length];

    const bodyTemplates = [
      `Dưới sự vận động của Lưu Nhật tinh tú (${chosenEnergy.theme}), hôm nay mang đến nguồn năng lượng vô cùng dồi dào cho ${name || "Mệnh chủ"}. Trạng thái tinh thần của bạn được cải thiện rõ rệt, thúc đẩy sự tự tin trong giao tiếp và ra quyết định. Các mối liên kết xã hội trong ngày có xu hướng xoay chuyển thuận lợi, đặc biệt là khi tương tác với đồng nghiệp hoặc cộng sự quý nhân kề cận. Hãy tận dụng tối đa chu kỳ cát địa này để thúc tiến các dự định đang ấp ủ.`,
      `Nhật trình dịch chuyển năng lượng ngày hôm nay (${chosenEnergy.theme}) yêu cầu ${name || "Mệnh chủ"} thực hiện các bước đi chậm rãi và thấu đáo hơn. Trực giác tinh nhạy sẽ là cây kim chỉ nam giúp bạn nhìn thấu suốt bản chất của các khúc mắc tài chính hoặc công việc chưa dứt điểm. Đây là thời cơ vàng để lập chương trình kế hoạch hành động trung hạn, làm sạch năng lượng gia đạo, và chăm sóc thể chất thay vì vội vã triển khai các thương vụ rủi ro cao.`,
      `Hành trình các vì sao hôm nay phản ánh thế ${chosenEnergy.theme} mang đầy tính bức phá và động lực. Sức sống nội tại của bản mệnh thúc giục bạn dấn thân tháo gỡ những trở ngại cũ kỹ, tái cấu trúc sinh lượng làm việc hay học tập thường nhật. Dẫu sẽ gặp đôi chút áp lực đối kháng nhẹ từ ngoại cảnh, khả năng tự cân bằng và năng lực xoay chuyển tình thế bẩm sinh sẽ giúp diện mạo vận trình của bạn khép lại mỹ mãn.`
    ];
    const chosenBody = bodyTemplates[magicSeed % bodyTemplates.length];

    const adviceTemplates = [
      "Hãy giữ tâm thái nhã nhặn, lấy tĩnh chế động và chú trọng bồi dưỡng các mối quan hệ hỗ trợ trung thành.",
      "Xây dựng kế hoạch kỷ luật hành động chi tiết, tránh đưa tin đồn thất thiệt và quản trị tài chính ở chế độ phòng vệ tỉ mỉ.",
      "Tín thác vào trực giác bản năng của chính mình, hào phóng trợ giúp đồng hành xung quanh để gia tăng dồi dào phúc đức bách niên."
    ];
    const chosenAdvice = adviceTemplates[magicSeed % adviceTemplates.length];

    return {
      transitEnergy: chosenEnergy.theme,
      energyRating: chosenEnergy.rate,
      transitHeading: chosenEnergy.heading,
      transitBody: chosenBody,
      auspiciousHours: chosenHours,
      celestialAdvice: chosenAdvice
    };
  };

  // If no Gemini, fallback directly
  if (!ai) {
    return res.json(getFallbackTransit());
  }

  const promptText = `Hãy lập một bản lưu nhật (Daily Celestial Transit / Vận Trình Tinh Tú Hàng Ngày) ngắn gọn dựa trên Tử Vi vi lượng vi mô cho thông tin sau:
- Mệnh chủ: ${name || "Nặc danh"}
- Giới tính: ${gender === "male" ? "Nam" : "Nữ"}
- Ngày sinh gốc: ${birthDate || "1995-10-24"}
- Giờ sinh gốc: ${birthTime || "05"}
- Ngày cần dự báo thời tiết tinh tú (Lưu Nhật): Ngày hôm nay (${todayStr})

Yêu cầu dự báo uyên bác bằng tiếng Việt, phản ánh sự lưu chuyển khí chất tinh tú ngày hôm nay tác động thế nào tới bản mệnh và các cung độ chính trong biểu đồ, có màu sắc huyền học kỳ vĩ nhưng thiết thực đời thường. Trả về đúng định dạng JSON Schema chỉ định, không thêm bớt ký tự nào bên ngoài.`;

  const systemInstruction = `Bạn là một nhà Chiêm tinh Tử Vi cao cấp lỗi lạc. Hãy dự trù lưu nhật tinh tú ngày hôm nay cho mệnh chủ dưới dạng JSON chuẩn khớp chính xác 100% với Schema định nghĩa.`;

  try {
    const response = await ai.models.generateContent({
      model: "gemini-3.5-flash",
      contents: promptText,
      config: {
        systemInstruction,
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            transitEnergy: {
              type: Type.STRING,
              description: "Tên dải năng lượng chủ đạo tinh tú của ngày hôm nay dài 3-5 từ (ví dụ: 'Thái Dương Vương Địa', 'Cự Môn Điệp Sát', 'Hóa Lộc Sinh Tài')."
            },
            energyRating: {
              type: Type.INTEGER,
              description: "Điểm số chỉ số hòa hợp tinh tú lưu nhật hôm nay từ 1 đến 100."
            },
            transitHeading: {
              type: Type.STRING,
              description: "Tiêu đề tóm tắt khí vận hôm nay (ví dụ: 'Ánh dương hội tụ, hanh thông mưu sự')."
            },
            transitBody: {
              type: Type.STRING,
              description: "Bản tin dự báo chi tiết sâu sắc ảnh hưởng lưu nhật đến các cung của bản mệnh, các cát tinh tinh văn bọc lót giúp vượt qua nghịch cảnh (khoảng 100-150 chữ)."
            },
            auspiciousHours: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: "Danh sách 3 khung giờ hoàng đạo/cát lợi nhất hôm nay kèm tên Địa Chi tương ứng."
            },
            celestialAdvice: {
              type: Type.STRING,
              description: "Lời khuyên thông tuệ cải vận đón lành cho ngày hôm nay (tối đa 2 câu)."
            }
          },
          required: ["transitEnergy", "energyRating", "transitHeading", "transitBody", "auspiciousHours", "celestialAdvice"]
        }
      }
    });

    const textOutput = response.text?.trim() || "";
    const cleanJson = textOutput.replace(/```json|```/g, "").trim();
    const parsedData = JSON.parse(cleanJson);
    return res.json(parsedData);
  } catch (err35: any) {
    console.warn("Transit generation on 3.5 failed, trying 3.1-flash-lite fallback:", err35.message || err35);
    try {
      if (!ai) throw new Error("No AI");
      const response15 = await ai.models.generateContent({
        model: "gemini-3.1-flash-lite",
        contents: promptText,
        config: {
          systemInstruction,
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              transitEnergy: { type: Type.STRING },
              energyRating: { type: Type.INTEGER },
              transitHeading: { type: Type.STRING },
              transitBody: { type: Type.STRING },
              auspiciousHours: { type: Type.ARRAY, items: { type: Type.STRING } },
              celestialAdvice: { type: Type.STRING }
            },
            required: ["transitEnergy", "energyRating", "transitHeading", "transitBody", "auspiciousHours", "celestialAdvice"]
          }
        }
      });
      const textOutput15 = response15.text?.trim() || "";
      const cleanJson15 = textOutput15.replace(/```json|```/g, "").trim();
      const parsedData15 = JSON.parse(cleanJson15);
      return res.json(parsedData15);
    } catch (err15) {
      console.warn("transit 3.1-flash-lite fallback failed, serving local forecast:", err15);
      return res.json(getFallbackTransit());
    }
  }
});

// Configure Vite middleware
async function setupServer() {
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on host 0.0.0.0 and port ${PORT}`);
  });
}

setupServer();
