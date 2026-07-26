const { Solar } = require('lunar-javascript');

const HS_VI = { '甲':'Giáp','乙':'Ất','丙':'Bính','丁':'Đinh','戊':'Mậu','己':'Kỷ','庚':'Canh','辛':'Tân','壬':'Nhâm','癸':'Quý' };
const EB_VI = { '子':'Tý','丑':'Sửu','寅':'Dần','卯':'Mão','辰':'Thìn','巳':'Tỵ','午':'Ngọ','未':'Mùi','申':'Thân','酉':'Dậu','戌':'Tuất','亥':'Hợi' };
const NAYIN_VI = {
  '海中金':'Hải Trung Kim','炉中火':'Lô Trung Hỏa','大林木':'Đại Lâm Mộc','路旁土':'Lộ Bàng Thổ',
  '剑锋金':'Kiếm Phong Kim','山头火':'Sơn Đầu Hỏa','涧下水':'Giản Hạ Thủy','城头土':'Thành Đầu Thổ',
  '白蜡金':'Bạch Lạp Kim','杨柳木':'Dương Liễu Mộc','泉中水':'Tuyền Trung Thủy','屋上土':'Ốc Thượng Thổ',
  '霹雳火':'Tích Lịch Hỏa','松柏木':'Tùng Bách Mộc','长流水':'Trường Lưu Thủy','沙中金':'Sa Trung Kim',
  '山下火':'Sơn Hạ Hỏa','平地木':'Bình Địa Mộc','壁上土':'Bích Thượng Thổ','金箔金':'Kim Bạc Kim',
  '覆灯火':'Phú Đăng Hỏa','天河水':'Thiên Hà Thủy','大驿土':'Đại Dịch Thổ','钗钏金':'Thoa Xuyến Kim',
  '桑柘木':'Tang Thá Mộc','大溪水':'Đại Khê Thủy','沙中土':'Sa Trung Thổ','天上火':'Thiên Thượng Hỏa',
  '石榴木':'Thạch Lựu Mộc','大海水':'Đại Hải Thủy',
};
const ZHIXING_VI = {
  '建':'Kiến','除':'Trừ','满':'Mãn','平':'Bình','定':'Định',
  '执':'Chấp','破':'Phá','危':'Nguy','成':'Thành','收':'Thu','开':'Khai','闭':'Bế',
};
const ZHIXING_LUCK = {
  '建':'Bình thường','除':'Tốt','满':'Tốt','平':'Bình thường','定':'Tốt',
  '执':'Bình thường','破':'Xấu','危':'Bình thường','成':'Rất tốt','收':'Tốt','开':'Rất tốt','闭':'Xấu',
};
const ZHIXING_DESC = {
  '建':'Ngày Kiến — thích hợp tế tự, khởi sự nhẹ nhàng. Không khai trương, hôn nhân, phá thổ.',
  '除':'Ngày Trừ — ngày giải trừ, tốt chữa bệnh, dọn dẹp. Không đặt đại sự.',
  '满':'Ngày Mãn — ngày viên mãn, tốt khai trương, nhập trạch, hôn nhân. Tránh phẫu thuật.',
  '平':'Ngày Bình — ngày trung hòa, tốt xuất hành, giao dịch nhỏ. Tránh khai trương lớn.',
  '定':'Ngày Định — ngày vững chắc, tốt ký kết, hôn nhân, nhập học. Tránh kiện tụng.',
  '执':'Ngày Chấp — ngày thực thi, tốt bắt đầu công việc. Tránh khai trương, nhập trạch.',
  '破':'Ngày Phá — ngày phá hoại, chỉ tốt phá dỡ, phẫu thuật. Tránh đại sự.',
  '危':'Ngày Nguy — ngày nguy hiểm, tốt tế lễ, chữa bệnh. Tránh leo cao, xuất hành xa.',
  '成':'Ngày Thành — ngày thành tựu, NGÀY TỐT NHẤT: khai trương, hôn nhân, nhập trạch.',
  '收':'Ngày Thu — ngày thu hoạch, tốt giao dịch tài chính, thu tiền. Tránh khai trương lần đầu.',
  '开':'Ngày Khai — ngày khai mở, rất tốt học hành, khai trương, cưới hỏi, xuất hành.',
  '闭':'Ngày Bế — ngày đóng, tốt tích trữ, bảo quản. Tránh khai trương, hôn nhân, xuất hành.',
};
const LIU_YAO_VI = {
  '先胜':'Tiên Thắng — nửa đầu ngày tốt, nửa sau xấu',
  '友引':'Hữu Dẫn — tốt nhờ quý nhân giúp đỡ',
  '先负':'Tiên Phụ — nửa đầu xấu, nửa sau tốt',
  '佛灭':'Phật Diệt — ngày bình thường, không đặc biệt',
  '大安':'Đại An — ngày bình an, tốt mọi việc',
  '赤口':'Xích Khẩu — cẩn thận tranh luận, khẩu thiệt',
};
const LUNAR_MONTH_VI = {
  '正':'Giêng','二':'Hai','三':'Ba','四':'Tư','五':'Năm',
  '六':'Sáu','七':'Bảy','八':'Tám','九':'Chín','十':'Mười',
  '冬':'Mười Một','腊':'Chạp',
};
const LUNAR_DAY_VI_PREFIX = {
  '初':'Mùng ','十':'','二十':'','三十':'30',
};
const CN_NUM = {'一':'1','二':'2','三':'3','四':'4','五':'5','六':'6','七':'7','八':'8','九':'9','十':'10','十一':'11','十二':'12','十三':'13','十四':'14','十五':'15','十六':'16','十七':'17','十八':'18','十九':'19','二十':'20','廿一':'21','廿二':'22','廿三':'23','廿四':'24','廿五':'25','廿六':'26','廿七':'27','廿八':'28','廿九':'29','三十':'30'};

const YI_JI_VI = {
  '嫁娶':'Cưới hỏi','开市':'Khai trương','入宅':'Nhập trạch','出行':'Xuất hành',
  '祭祀':'Tế tự','祈福':'Cầu phúc','动土':'Động thổ','安床':'An giường',
  '安葬':'An táng','破土':'Phá thổ','修造':'Tu sửa nhà','交易':'Giao dịch',
  '立券':'Ký kết','纳财':'Thu tài lộc','开仓':'Mở kho','栽种':'Trồng trọt',
  '解除':'Giải trừ','求医':'Chữa bệnh','理发':'Cắt tóc','沐浴':'Tắm gội',
  '扫舍':'Dọn nhà','移徙':'Dọn nhà mới','纳采':'Hỏi cưới','会亲友':'Gặp gỡ bạn bè',
  '上梁':'Dựng nhà','造屋':'Xây nhà','求嗣':'Cầu con','订盟':'Đính hôn',
  '远行':'Xuất hành xa','作灶':'Sửa bếp','余事勿取':'Nên làm việc nhỏ',
  '馀事勿取':'Nên làm việc nhỏ','诸事不宜':'Không có việc tốt hôm nay',
  '开光':'Khai quang','纳畜':'Nuôi gia súc','牧养':'Chăn nuôi','伐木':'Chặt cây',
  '捕捉':'Săn bắt','畋猎':'Săn bắn','结网':'Đan lưới','教牛马':'Thuần hóa',
  '行丧':'Đám tang','破屋':'Phá nhà cũ','坏垣':'Phá tường',
};
const DIR_VI = {
  '正北':'Chính Bắc','正东':'Chính Đông','正南':'Chính Nam','正西':'Chính Tây',
  '东北':'Đông Bắc','东南':'Đông Nam','西南':'Tây Nam','西北':'Tây Bắc',
  '乾':'Tây Bắc','坤':'Tây Nam','艮':'Đông Bắc','巽':'Đông Nam',
};
const SHENGXIAO_VI = {
  '鼠':'Tý (Chuột)','牛':'Sửu (Trâu)','虎':'Dần (Hổ)','兔':'Mão (Thỏ)',
  '龙':'Thìn (Rồng)','蛇':'Tỵ (Rắn)','马':'Ngọ (Ngựa)','羊':'Mùi (Dê)',
  '猴':'Thân (Khỉ)','鸡':'Dậu (Gà)','狗':'Tuất (Chó)','猪':'Hợi (Lợn)',
};
const STEM_LUCKY_NUMS = {
  '甲':['1','2'],'乙':['1','2'],'丙':['3','4','9'],'丁':['3','4','9'],
  '戊':['5','10'],'己':['5','10'],'庚':['4','9'],'辛':['4','9'],
  '壬':['1','6'],'癸':['1','6'],
};
const NAYIN_LUCKY_COLORS = {
  '金':['Trắng','Vàng kim','Xám bạc'],
  '木':['Xanh lá','Xanh lam','Ngọc lục'],
  '水':['Đen','Xanh navy','Xanh đậm'],
  '火':['Đỏ','Cam','Tím'],
  '土':['Vàng','Nâu đất','Be'],
};

function translateArr(arr, isJi = false) {
  const filtered = arr.filter(s => s !== '馀事勿取' && s !== '余事勿取');
  return filtered.map(s => YI_JI_VI[s] || s);
}

function translateLunarDay(cn) {
  return CN_NUM[cn] || cn;
}

function translateLunarMonth(cn) {
  // cn is like "四月" or just "四"
  const key = cn.replace('月','').replace('闰','');
  const isLeap = cn.includes('闰');
  const name = LUNAR_MONTH_VI[key] || key;
  return (isLeap ? 'Nhuận ' : '') + 'Tháng ' + name;
}

function getAlmanacForDate(dateStr) {
  const [y, m, d] = (dateStr || new Date().toISOString().slice(0,10)).split('-').map(Number);
  const solar = Solar.fromYmd(y, m, d);
  const lunar = solar.getLunar();

  const dayGZ = lunar.getDayInGanZhi();
  const dayGan = lunar.getDayGan();
  const dayZhi = lunar.getDayZhi();
  const yearGZ = lunar.getYearInGanZhi();
  const monthGZ = lunar.getMonthInGanZhi();

  const zhiXingCN = lunar.getZhiXing();
  const dayNaYin = lunar.getDayNaYin();
  const naYinElement = dayNaYin.slice(-1) === '金' ? '金' : dayNaYin.slice(-1) === '木' ? '木' :
    dayNaYin.slice(-1) === '水' ? '水' : dayNaYin.slice(-1) === '火' ? '火' : '土';

  const yiRaw = lunar.getDayYi();
  const jiRaw = lunar.getDayJi();
  let yi = translateArr(yiRaw).slice(0, 7);
  let ji = translateArr(jiRaw, true).slice(0, 7);

  // Fallback from zhiXing data
  if (yi.length === 0 && ZHIXING_VI[zhiXingCN]) {
    const desc = ZHIXING_DESC[zhiXingCN] || '';
    const yiMatch = desc.match(/tốt (.+?)\./i);
    if (yiMatch) yi = yiMatch[1].split(/[,，、]/);
  }

  const posXi = DIR_VI[lunar.getDayPositionXi()] || lunar.getDayPositionXi();
  const posCai = DIR_VI[lunar.getDayPositionCai()] || lunar.getDayPositionCai();
  const liuYao = LIU_YAO_VI[lunar.getLiuYao()] || lunar.getLiuYao();
  const xiu = lunar.getXiu();
  const xiuLuck = lunar.getXiuLuck();

  function tVI(gz) {
    return gz.split('').map(c => HS_VI[c] || EB_VI[c] || c).join('');
  }

  return {
    solar: { y, m, d },
    lunarDate: `${translateLunarMonth(lunar.getMonthInChinese())} · Ngày ${translateLunarDay(lunar.getDayInChinese())}`,
    yearGanZhi: tVI(yearGZ),
    monthGanZhi: tVI(monthGZ),
    dayGanZhi: tVI(dayGZ),
    naYin: NAYIN_VI[dayNaYin] || dayNaYin,
    zhiXing: { cn: zhiXingCN, vi: ZHIXING_VI[zhiXingCN] || zhiXingCN, luck: ZHIXING_LUCK[zhiXingCN] || 'Bình thường', desc: ZHIXING_DESC[zhiXingCN] || '' },
    yi,
    ji,
    liuYao,
    xiu: `${xiu} · ${xiuLuck === '吉' ? 'Cát' : xiuLuck === '凶' ? 'Hung' : xiuLuck}`,
    luckyNumbers: STEM_LUCKY_NUMS[dayGan] || ['1','6'],
    luckyColors: NAYIN_LUCKY_COLORS[naYinElement] || ['Vàng','Đỏ'],
    luckyDirections: { happiness: posXi, wealth: posCai },
    yearZodiac: SHENGXIAO_VI[lunar.getYearShengXiao()] || lunar.getYearShengXiao(),
  };
}

module.exports = { getAlmanacForDate };
