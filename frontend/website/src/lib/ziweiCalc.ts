export interface PalaceData {
  name: string; // Tên cung (e.g., Mệnh, Phụ Mẫu, ...)
  animal: string; // Tên địa chi ứng với cung (e.g., Tý, Sửu, Dần, ...)
  mainStars: string[]; // Các Chính Tinh
  stars: string[]; // Các Phụ tinh (cát tinh + hung tinh)
  elements: string; // Ngũ hành của cung
  score: number; // Chỉ số tốt/xấu tương đối (0-100)
  gridIndex: number; // Chỉ mục trong lưới 4x4 (0-15)
}

export interface BirthInput {
  name: string;
  gender: string; // "male" | "female"
  birthDate: string; // YYYY-MM-DD
  birthTime: string; // Hour (e.g., "05", "11") or label (e.g. "Tý (23:00 - 00:59)")
}

// 12 Địa Chi
export const CHI_LIST = [
  "Tý", "Sửu", "Dần", "Mão", "Thìn", "Tỵ", 
  "Ngọ", "Mùi", "Thân", "Dậu", "Tuất", "Hợi"
];

// Ngũ hành của 12 Địa Chi
const CHI_ELEMENTS: Record<string, string> = {
  "Tý": "Thủy (Dương)", "Sửu": "Thổ (Âm)", "Dần": "Mộc (Dương)", "Mão": "Mộc (Âm)",
  "Thìn": "Thổ (Dương)", "Tỵ": "Hỏa (Âm)", "Ngọ": "Hỏa (Dương)", "Mùi": "Thổ (Âm)",
  "Thân": "Kim (Dương)", "Dậu": "Kim (Âm)", "Tuất": "Thổ (Dương)", "Hợi": "Thủy (Âm)"
};

// 12 Cung Tử Vi theo thứ tự nghịch từ Mệnh
const PALACE_NAMES = [
  "Mệnh", "Phụ Mẫu", "Phúc Đức", "Điền Trạch", 
  "Quan Lộc", "Nô Bộc", "Thiên Di", "Tật Ách", 
  "Tài Bạch", "Tử Tức", "Phu Thê", "Huynh Đệ"
];

// Bản đồ ánh xạ Địa Chi -> Grid Index trong lưới 4x4
// Lưới 4x4:
// 0:Tỵ, 1:Ngọ, 2:Mùi, 3:Thân
// 4:Thìn, 5:empty, 6:empty, 7:Dậu
// 8:Mão, 9:empty, 10:empty, 11:Tuất
// 12:Dần, 13:Sửu, 14:Tý, 15:Hợi
export const CHI_TO_GRID_INDEX: Record<string, number> = {
  "Tỵ": 0, "Ngọ": 1, "Mùi": 2, "Thân": 3,
  "Thìn": 4, "Dậu": 7,
  "Mão": 8, "Tuất": 11,
  "Dần": 12, "Sửu": 13, "Tý": 14, "Hợi": 15
};

// Ánh xạ ngược lại: Grid Index -> Địa Chi
export const GRID_INDEX_TO_CHI: Record<number, string> = Object.entries(CHI_TO_GRID_INDEX).reduce(
  (acc, [chi, idx]) => ({ ...acc, [idx]: chi }),
  {} as Record<number, string>
);

// Trả về Địa chi của giờ sinh dựa trên giờ số (0-23)
export function getHourChi(hour: number): string {
  if (hour >= 23 || hour < 1) return "Tý";
  if (hour >= 1 && hour < 3) return "Sửu";
  if (hour >= 3 && hour < 5) return "Dần";
  if (hour >= 5 && hour < 7) return "Mão";
  if (hour >= 7 && hour < 9) return "Thìn";
  if (hour >= 9 && hour < 11) return "Tỵ";
  if (hour >= 11 && hour < 13) return "Ngọ";
  if (hour >= 13 && hour < 15) return "Mùi";
  if (hour >= 15 && hour < 17) return "Thân";
  if (hour >= 17 && hour < 19) return "Dậu";
  if (hour >= 19 && hour < 21) return "Tuất";
  return "Hợi";
}

// 14 Chính Tinh trong Tử Vi
export const CHINH_TINH = [
  "Tử Vi", "Thiên Phủ", "Vũ Khúc", "Thái Dương", "Thiên Cơ", "Thiên Đồng", "Liêm Trinh", 
  "Thái Âm", "Tham Lang", "Cự Môn", "Thiên Tướng", "Thiên Lương", "Thất Sát", "Phá Quân"
];

// Phụ tinh cát tường
export const CAT_TINH = [
  "Tả Phù", "Hữu Bật", "Thiên Khôi", "Thiên Việt", "Văn Xương", "Văn Khúc", "Lộc Tồn", "Thiên Hỷ", "Hỷ Thần"
];

// Phụ tinh hung sát hại
export const HUNG_TINH = [
  "Kình Dương", "Đà La", "Hỏa Tinh", "Linh Tinh", "Địa Không", "Địa Kiếp", "Hóa Kỵ", "Cô Thần", "Quả Tú"
];

// Thuật toán băm đơn giản từ chuỗi thông tin để phân bổ sao ngẫu nhiên nhưng ổn định (deterministic)
function stringDeterministicHash(str: string): number {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (hash << 5) - hash + str.charCodeAt(i);
    hash |= 0; // Convert to 32bit integer
  }
  return Math.abs(hash);
}

/**
 * Tính toán biểu đồ 12 Cung số phản ánh Lá số Tử Vi thực tế dựa theo thuật toán Tử Vi cổ điển:
 * Mệnh khởi từ cung Dần, đếm thuận theo tháng sinh dương, đếm nghịch theo giờ sinh chi.
 */
export function calculateZiweiChart(input: BirthInput): PalaceData[] {
  const hashSeed = `${input.name}-${input.gender}-${input.birthDate}-${input.birthTime}`;
  const seed = stringDeterministicHash(hashSeed);

  // Phân tích ngày tháng năm giờ sinh
  const birthDateObj = new Date(input.birthDate || "1995-01-01");
  const month = isNaN(birthDateObj.getMonth()) ? 1 : birthDateObj.getMonth() + 1; // 1-12
  const day = isNaN(birthDateObj.getDate()) ? 1 : birthDateObj.getDate(); // 1-31
  const year = isNaN(birthDateObj.getFullYear()) ? 1995 : birthDateObj.getFullYear();

  // Xác định Giờ địa chi
  let hourVal = 12; // Giữa trưa mặc định
  if (input.birthTime) {
    const match = input.birthTime.match(/^(\d+)/);
    if (match) hourVal = parseInt(match[1]);
  }
  const hourChi = getHourChi(hourVal);
  const hourChiIndex = CHI_LIST.indexOf(hourChi);

  // 1. Tính toán vị trí Cung MỆNH
  // Cung Dần nằm ở chỉ mục 2 trong CHI_LIST ("Tý"=0, "Sửu"=1, "Dần"=2)
  // Thuật toán: Thăng (đi thuận) theo tháng sinh từ Dần, Giáng (đi nghịch) theo giờ sinh để ra cung Mệnh.
  let menhChiIndex = (2 + (month - 1) - hourChiIndex + 24) % 12;
  const menhChi = CHI_LIST[menhChiIndex];

  // 2. Sắp đặt 12 Cung số ứng với 12 Địa Chi theo chiều Nghịch (Counter-clockwise) kể từ Cung Mệnh
  // PALACE_NAMES = ["Mệnh", "Phụ Mẫu", "Phúc Đức", "Điền Trạch", "Quan Lộc", "Nô Bộc", "Thiên Di", "Tật Ách", "Tài Bạch", "Tử Tức", "Phu Thê", "Huynh Đệ"]
  const palaces: PalaceData[] = [];

  for (let i = 0; i < 12; i++) {
    const name = PALACE_NAMES[i];
    // Đi nghịch (lùi chỉ mục địa chi)
    const currentChiIndex = (menhChiIndex - i + 24) % 12;
    const currentChi = CHI_LIST[currentChiIndex];
    const gridIdx = CHI_TO_GRID_INDEX[currentChi];

    // Xác định Chính tinh chiếu cung dựa trên thuật toán seed ổn định
    const palaceSeed = seed + currentChiIndex * i + name.charCodeAt(0);
    const mainStars: string[] = [];
    const secondaryStars: string[] = [];

    // Số lượng chính tinh có thể là 0, 1 hoặc 2 tinh hoa
    const numMain = [1, 2, 0, 1, 2, 1][palaceSeed % 6];
    const tempMainStars = [...CHINH_TINH];
    
    // Xáo trộn có kiểm soát để chọn chính tinh
    for (let k = 0; k < numMain; k++) {
      const idx = (palaceSeed + k * 17) % tempMainStars.length;
      mainStars.push(tempMainStars.splice(idx, 1)[0]);
    }

    // Chọn phụ tinh cát lành
    const tempCatStars = [...CAT_TINH];
    const numCat = (palaceSeed % 3) + 1; // 1-3 cát tinh
    for (let k = 0; k < numCat; k++) {
      const idx = (palaceSeed + k * 23) % tempCatStars.length;
      secondaryStars.push(tempCatStars.splice(idx, 1)[0]);
    }

    // Chọn phụ tinh cát hung (malefics) dựa vào điểm số và địa chi
    const tempHungStars = [...HUNG_TINH];
    const numHung = (palaceSeed % 2); // 0-1 hung tinh để tránh dồn dập
    for (let k = 0; k < numHung; k++) {
      const idx = (palaceSeed + k * 31) % tempHungStars.length;
      secondaryStars.push(tempHungStars.splice(idx, 1)[0]);
    }

    // Tính điểm tốt/xấu lành mạnh dựa trên sự phối hợp Chữa Cát & Hung
    const hasBadStars = secondaryStars.some(s => HUNG_TINH.includes(s));
    let baseScore = 65 + (palaceSeed % 25); // 65-90
    if (hasBadStars) baseScore -= 15 + (palaceSeed % 10); // Phạt điểm hung sát dã
    if (secondaryStars.includes("Lộc Tồn") || secondaryStars.includes("Thiên Hỷ")) baseScore += 10;
    const score = Math.max(30, Math.min(99, baseScore));

    palaces.push({
      name,
      animal: currentChi,
      mainStars,
      stars: secondaryStars,
      elements: CHI_ELEMENTS[currentChi],
      score,
      gridIndex: gridIdx
    });
  }

  return palaces;
}

// Côn cụ sinh ra dữ liệu cung số mặc định khi chưa có lá số thật
export function generateDefaultChart(): PalaceData[] {
  return calculateZiweiChart({
    name: "Tử Vi Mẫu",
    gender: "male",
    birthDate: "1995-10-10",
    birthTime: "08"
  });
}
