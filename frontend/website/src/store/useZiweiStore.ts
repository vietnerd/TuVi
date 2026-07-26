import { create } from "zustand";
import { PalaceData, BirthInput, calculateZiweiChart, generateDefaultChart } from "../lib/ziweiCalc";

interface ZiweiStore {
  selectedCung: PalaceData | null;
  setSelectedCung: (cung: PalaceData | null) => void;
  birthInput: BirthInput;
  setBirthInput: (input: BirthInput) => void;
  chartData: PalaceData[];
  setChartData: (data: PalaceData[]) => void;
  isInitial: boolean;
  calculateAndSetChart: (input: BirthInput) => void;
  resetToDefault: () => void;
}

const getInitialState = () => {
  const defaultInput: BirthInput = {
    name: "Độ Bản Thần Nhân",
    gender: "male",
    birthDate: "1995-10-24",
    birthTime: "05", // Giờ Mão
  };

  if (typeof window === "undefined") {
    return {
      birthInput: defaultInput,
      chartData: calculateZiweiChart(defaultInput),
      selectedCung: null,
      isInitial: true,
    };
  }

  const params = new URLSearchParams(window.location.search);
  const name = params.get("name");
  const gender = params.get("gender");
  const birthDate = params.get("date");
  const birthTime = params.get("time");
  const selectedCungName = params.get("selected");

  if (name || birthDate) {
    const customInput: BirthInput = {
      name: name || "Huyền Nhân",
      gender: gender === "female" ? "female" : "male",
      birthDate: birthDate || "1995-10-24",
      birthTime: birthTime || "05",
    };
    const chart = calculateZiweiChart(customInput);
    const selected = chart.find(c => c.name === selectedCungName) || null;
    return {
      birthInput: customInput,
      chartData: chart,
      selectedCung: selected,
      isInitial: false,
    };
  }

  // Fallback: read handoff from PWA via localStorage
  try {
    const raw = localStorage.getItem("tuvi_explore_data");
    if (raw) {
      const handoff = JSON.parse(raw);
      if (handoff.date) {
        const customInput: BirthInput = {
          name: handoff.name || "Huyền Nhân",
          gender: handoff.gender === "female" ? "female" : "male",
          birthDate: handoff.date,
          birthTime: String(handoff.time ?? "05"),
        };
        const chart = calculateZiweiChart(customInput);
        return { birthInput: customInput, chartData: chart, selectedCung: null, isInitial: false };
      }
    }
  } catch (_) { /* ignore */ }

  return {
    birthInput: defaultInput,
    chartData: calculateZiweiChart(defaultInput),
    selectedCung: null,
    isInitial: true,
  };
};

const initialState = getInitialState();

export const useZiweiStore = create<ZiweiStore>((set) => ({
  selectedCung: initialState.selectedCung,
  setSelectedCung: (cung) => set({ selectedCung: cung }),
  birthInput: initialState.birthInput,
  setBirthInput: (input) => set({ birthInput: input }),
  chartData: initialState.chartData,
  setChartData: (data) => set({ chartData: data }),
  isInitial: initialState.isInitial,
  calculateAndSetChart: (input) => set(() => {
    const data = calculateZiweiChart(input);
    return {
      birthInput: input,
      chartData: data,
      selectedCung: null, // Reset chi tiết hóa giải
      isInitial: false,
    };
  }),
  resetToDefault: () => set(() => {
    // Clear URL parameters upon resetting to keep address bar pristine
    if (typeof window !== "undefined" && window.history.replaceState) {
      const url = new URL(window.location.href);
      url.search = "";
      window.history.replaceState({}, "", url.toString());
    }
    const defaultInput: BirthInput = {
      name: "Độ Bản Thần Nhân",
      gender: "male",
      birthDate: "1995-10-24",
      birthTime: "05",
    };
    return {
      birthInput: defaultInput,
      chartData: calculateZiweiChart(defaultInput),
      selectedCung: null,
      isInitial: true,
    };
  }),
}));
