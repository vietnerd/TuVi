// app.jsx — TỬ VI redesign · main app
const { useState: useS, useEffect: useE, useRef: useR } = React;

const TWEAK_DEFAULTS = /*EDITMODE-BEGIN*/{
  "bg": "parchment",
  "red": ["#8c1d1d", "#6a1414", "#ab2e22"],
  "gold": ["#b58836", "#a87c30", "#d8b878"],
  "ornament": "rich",
  "fontPair": "Playfair",
  "radius": 16
}/*EDITMODE-END*/;

const FONT_MAP = {
  "Playfair": "'Playfair Display', Georgia, serif",
  "Cormorant": "'Cormorant Garamond', Georgia, serif",
  "Noto": "'Noto Serif', Georgia, serif",
};

function App() {
  const [t, setTweak] = useTweaks(TWEAK_DEFAULTS);
  const [screen, setScreen] = useS("home"); // home|palm|face|info|chart|loading|reading
  const [birth, setBirth] = useS({ date: null, hour: null, gender: null });
  const loadTimer = useR(null);

  useE(() => () => clearTimeout(loadTimer.current), []);

  // fit the device to the viewport (doesn't wrap the fixed Tweaks panel)
  useE(() => {
    function fit() {
      const s = Math.min((window.innerWidth - 24) / 402, (window.innerHeight - 24) / 874, 1);
      document.documentElement.style.setProperty("--device-scale", s);
    }
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);

  function toReading() {
    setScreen("loading");
    loadTimer.current = setTimeout(() => setScreen("reading"), 4500);
  }

  const ornClass =
    t.ornament === "subtle" ? "ornament-subtle ornament-off" :
    t.ornament === "normal" ? "ornament-subtle" : "";

  const rootStyle = {
    "--paper": t.bg === "solid" ? "#efe1c2" : "#f2e6cb",
    "--paper-deep": t.bg === "solid" ? "#e7d4ac" : "#e8d6b0",
    "--red": t.red[0], "--red-dark": t.red[1], "--red-bright": t.red[2],
    "--gold": t.gold[0], "--gold-line": t.gold[1], "--gold-soft": t.gold[2],
    "--radius": t.radius + "px",
    "--font-display": FONT_MAP[t.fontPair] || FONT_MAP.Playfair,
    height: "100%",
  };

  return (
    <React.Fragment>
      <div className="stage">
        <div className="device-wrap">
          <IOSDevice>
        <div className={"almanac-root " + ornClass} style={rootStyle}>
          <div className={"almanac-page " + (t.bg === "parchment" ? "tex" : "")}>
            {t.ornament === "rich" && <>
              <Cloud style={{ top: 70, right: -20 }} />
              <Cloud style={{ bottom: 120, left: -30, transform: "scaleX(-1)" }} />
            </>}

            {screen === "home" && <HomeScreen onStart={() => setScreen("palm")} />}
            {screen === "palm" && (
              <ScanScreen step={1} kind="hand" han="掌"
                title="Truy Quét Chỉ Tay"
                captions={["Nhận dạng đường Sinh Đạo…", "Phân tích đường Tâm Đạo…", "Đối chiếu đường Trí Đạo & Công Danh…"]}
                onNext={() => setScreen("face")} />
            )}
            {screen === "face" && (
              <ScanScreen step={2} kind="face" han="相"
                title="Truy Quét Khuôn Mặt"
                captions={["Dựng lưới ngũ quan…", "Đo tỷ lệ tam đình…", "Luận thần thái & khí sắc…"]}
                onNext={() => setScreen("info")} />
            )}
            {screen === "info" && <InfoScreen birth={birth} setBirth={setBirth} onSubmit={() => setScreen("chart")} />}
            {screen === "chart" && <ChartScreen birth={birth} onReading={toReading} />}
            {screen === "loading" && <ReadingLoader />}
            {screen === "reading" && <ReadingScreen onBack={() => setScreen("chart")} />}
          </div>
        </div>
          </IOSDevice>
        </div>
      </div>

      <TweaksPanel>
        <TweakSection label="Nền & Khung" />
        <TweakRadio label="Nền giấy" value={t.bg} options={["parchment", "solid"]} onChange={v => setTweak("bg", v)} />
        <TweakRadio label="Hoa văn" value={t.ornament} options={["subtle", "normal", "rich"]} onChange={v => setTweak("ornament", v)} />
        <TweakSlider label="Bo góc" value={t.radius} min={4} max={26} unit="px" onChange={v => setTweak("radius", v)} />
        <TweakSection label="Màu sắc" />
        <TweakColor label="Sắc đỏ" value={t.red} options={[
          ["#8c1d1d", "#6a1414", "#ab2e22"],
          ["#a82c1f", "#7e1c12", "#c2412c"],
          ["#7a1f2b", "#5a1320", "#9c2f3a"],
          ["#9e2418", "#73160e", "#bd3a22"],
        ]} onChange={v => setTweak("red", v)} />
        <TweakColor label="Sắc vàng" value={t.gold} options={[
          ["#b58836", "#a87c30", "#d8b878"],
          ["#c79a3c", "#b07f24", "#e7c882"],
          ["#9c7636", "#85622a", "#c6a76a"],
        ]} onChange={v => setTweak("gold", v)} />
        <TweakSection label="Kiểu chữ" />
        <TweakRadio label="Chữ tiêu đề" value={t.fontPair} options={["Playfair", "Cormorant", "Noto"]} onChange={v => setTweak("fontPair", v)} />
      </TweaksPanel>
    </React.Fragment>
  );
}

ReactDOM.createRoot(document.getElementById("root")).render(<App />);
