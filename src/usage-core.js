(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.__agCsUsageCore = factory();
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  const HOME_HEAT_WEEKS = 26;
  const HOME_HEAT_RAMP = [8, 28, 52, 76, 100];
  const HOME_HEAT_STEPS = HOME_HEAT_RAMP.length;
  const HOME_CHART_DAYS = 30;
  const HOME_MODEL_ROWS = 6;
  const HOME_MODEL_COLOUR_COUNT = 10;

  function resolveLang(langOrZh) {
    if (langOrZh === true) return 'zh-CN';
    if (langOrZh === false || langOrZh === null) return 'en';
    if (langOrZh === 'zh-TW' || langOrZh === 'yue' || langOrZh === 'en' || langOrZh === 'ja') return langOrZh;
    return 'zh-CN';
  }

  function pickByLang(map, langOrZh, fallback = '') {
    const l = resolveLang(langOrZh);
    if (!map) return fallback;
    if (map[l] !== undefined) return map[l];
    if (l === 'yue' && map['zh-TW'] !== undefined) return map['zh-TW'];
    return map['zh-CN'] !== undefined ? map['zh-CN'] : (map.en !== undefined ? map.en : fallback);
  }

  const HOME_RANGES = [
    { id: 'all', days: 0, labelZh: '全部', labelEn: 'All', labels: { 'zh-CN': '全部', 'zh-TW': '全部', yue: '全部', en: 'All', ja: '全期間' } },
    { id: '30d', days: 30, labelZh: '30 天', labelEn: '30d', labels: { 'zh-CN': '30 天', 'zh-TW': '30 天', yue: '30 日', en: '30d', ja: '30日間' } },
    { id: '7d', days: 7, labelZh: '7 天', labelEn: '7d', labels: { 'zh-CN': '7 天', 'zh-TW': '7 天', yue: '7 日', en: '7d', ja: '7日間' } },
  ];

  // Book yardsticks matched by token count (measured via o200k_base in dsh-claude-style).
  const HOME_BOOKS = [
    { key: 'tao', tokens: 7607, zh: '《道德经》', zhTW: '《道德經》', ja: '『老子（道徳経）』', en: 'Tao Te Ching' },
    { key: 'yellow', tokens: 7778, zh: '《黄色壁纸》', zhTW: '《黃色壁紙》', ja: '『黄色い壁紙』', en: 'The Yellow Wallpaper' },
    { key: 'meta', tokens: 27557, zh: '《变形记》', zhTW: '《變形記》', ja: '『変身』', en: 'Metamorphosis' },
    { key: 'jekyll', tokens: 34713, zh: '《化身博士》', zhTW: '《化身博士》', ja: '『ジーキル博士とハイド氏』', en: 'The Strange Case of Dr Jekyll and Mr Hyde' },
    { key: 'alice', tokens: 37248, zh: '《爱丽丝漫游奇境》', zhTW: '《愛麗絲夢遊仙境》', ja: '『不思議の国のアリス』', en: "Alice's Adventures in Wonderland" },
    { key: 'animal', tokens: 39000, zh: '《动物农场》', zhTW: '《動物農莊》', ja: '『動物農場』', en: 'Animal Farm' },
    { key: 'carol', tokens: 40306, zh: '《圣诞颂歌》', zhTW: '《小氣財神》', yue: '《聖誕頌歌》', ja: '『クリスマス・キャロル』', en: 'A Christmas Carol' },
    { key: 'wild', tokens: 42383, zh: '《野性的呼唤》', zhTW: '《野性的呼喚》', ja: '『野生の呼び声』', en: 'The Call of the Wild' },
    { key: 'time', tokens: 42817, zh: '《时间机器》', zhTW: '《時間機器》', ja: '『タイム・マシン』', en: 'The Time Machine' },
    { key: 'oz', tokens: 51004, zh: '《绿野仙踪》', zhTW: '《綠野仙蹤》', ja: '『オズの魔法使い』', en: 'The Wonderful Wizard of Oz' },
    { key: 'darkness', tokens: 52163, zh: '《黑暗之心》', zhTW: '《黑暗之心》', ja: '『闇の奥』', en: 'Heart of Darkness' },
    { key: 'faust', tokens: 53930, zh: '《浮士德》', zhTW: '《浮士德》', ja: '『ファウスト』', en: 'Faust' },
    { key: 'screw', tokens: 57484, zh: '《螺丝在拧紧》', zhTW: '《碧廬冤孽》', ja: '『ねじの回転』', en: 'The Turn of the Screw' },
    { key: 'aesop', tokens: 60707, zh: '《伊索寓言》', zhTW: '《伊索寓言》', ja: '『イソップ寓話』', en: "Aesop's Fables" },
    { key: 'peter', tokens: 63821, zh: '《彼得·潘》', zhTW: '《小飛俠彼得潘》', ja: '『ピーター・パン』', en: 'Peter Pan' },
    { key: 'gatsby', tokens: 65763, zh: '《了不起的盖茨比》', zhTW: '《大亨小傳》', ja: '『グレート・ギャツビー』', en: 'The Great Gatsby' },
    { key: 'prince', tokens: 66670, zh: '《君主论》', zhTW: '《君王論》', ja: '『君主論』', en: 'The Prince' },
    { key: 'invisible', tokens: 68163, zh: '《隐形人》', zhTW: '《隱形人》', ja: '『透明人間』', en: 'The Invisible Man' },
    { key: 'andersen', tokens: 73931, zh: '《安徒生童话》', zhTW: '《安徒生童話》', ja: '『アンデルセン童話集』', en: "Andersen's Fairy Tales" },
    { key: 'worlds', tokens: 80168, zh: '《世界大战》', zhTW: '《世界大戰》', ja: '『宇宙戦争』', en: 'The War of the Worlds' },
    { key: 'beyond', tokens: 89836, zh: '《善恶的彼岸》', zhTW: '《善惡的彼岸》', ja: '『善悪の彼岸』', en: 'Beyond Good and Evil' },
    { key: 'whitefang', tokens: 96418, zh: '《白牙》', zhTW: '《白牙》', ja: '『白い牙』', en: 'White Fang' },
    { key: 'meditations', tokens: 96973, zh: '《沉思录》', zhTW: '《沉思錄》', ja: '『自省録』', en: 'Meditations' },
    { key: 'frankenstein', tokens: 97886, zh: '《弗兰肯斯坦》', zhTW: '《科學怪人》', ja: '『フランケンシュタイン』', en: 'Frankenstein' },
    { key: 'stone', tokens: 100000, zh: '《哈利·波特与魔法石》', zhTW: '《哈利波特：神秘的魔法石》', ja: '『ハリー・ポッターと賢者の石』', en: "Harry Potter and the Philosopher's Stone" },
    { key: 'dorian', tokens: 106339, zh: '《道林·格雷的画像》', zhTW: '《格雷的畫像》', ja: '『ドリアン・グレイの肖像』', en: 'The Picture of Dorian Gray' },
    { key: 'tolive', tokens: 115000, zh: '《活着》', zhTW: '《活著》', ja: '『生きる』', en: 'To Live' },
    { key: 'hobbit', tokens: 123000, zh: '《霍比特人》', zhTW: '《哈比人歷險記》', yue: '《哈比人》', ja: '『ホビットの冒険』', en: 'The Hobbit' },
    { key: 'grimm', tokens: 132467, zh: '《格林童话》', zhTW: '《格林童話》', ja: '『グリム童話集』', en: "Grimms' Fairy Tales" },
    { key: '1984', tokens: 136278, zh: '《一九八四》', zhTW: '《一九八四》', ja: '『1984年』', en: 'Nineteen Eighty-Four' },
    { key: 'sherlock', tokens: 138725, zh: '《福尔摩斯冒险史》', zhTW: '《福爾摩斯冒險史》', ja: '『シャーロック・ホームズの冒険』', en: 'The Adventures of Sherlock Holmes' },
    { key: 'gulliver', tokens: 138958, zh: '《格列佛游记》', zhTW: '《格列佛遊記》', ja: '『ガリヴァー旅行記』', en: "Gulliver's Travels" },
    { key: 'walden', tokens: 152659, zh: '《瓦尔登湖》', zhTW: '《湖濱散記》', ja: '『ウォールデン 森の生活』', en: 'Walden' },
    { key: 'crusoe', tokens: 153596, zh: '《鲁滨逊漂流记》', zhTW: '《魯賓遜漂流記》', ja: '『ロビンソン・クルーソー』', en: 'Robinson Crusoe' },
    { key: 'huck', tokens: 154263, zh: '《哈克贝利·费恩历险记》', zhTW: '《頑童歷險記》', ja: '『ハックルベリー・フィンの冒険』', en: 'Adventures of Huckleberry Finn' },
    { key: 'divine', tokens: 157765, zh: '《神曲》', zhTW: '《神曲》', ja: '『神曲』', en: 'The Divine Comedy' },
    { key: 'bovary', tokens: 159575, zh: '《包法利夫人》', zhTW: '《包法利夫人》', ja: '『ボヴァリー夫人』', en: 'Madame Bovary' },
    { key: 'zarathustra', tokens: 161488, zh: '《查拉图斯特拉如是说》', zhTW: '《查拉圖斯特拉如是說》', ja: '『ツァラトゥストラはこう語った』', en: 'Thus Spoke Zarathustra' },
    { key: 'pride', tokens: 171701, zh: '《傲慢与偏见》', zhTW: '《傲慢與偏見》', ja: '『高慢と偏見』', en: 'Pride and Prejudice' },
    { key: 'odyssey', tokens: 173150, zh: '《奥德赛》', zhTW: '《奧德賽》', ja: '『オデュッセイア』', en: 'The Odyssey' },
    { key: 'twocities', tokens: 187333, zh: '《双城记》', zhTW: '《雙城記》', ja: '『二都物語』', en: 'A Tale of Two Cities' },
    { key: 'threebody', tokens: 202000, zh: '《三体》', zhTW: '《三體》', ja: '『三体』', en: 'The Three-Body Problem' },
    { key: 'dracula', tokens: 213648, zh: '《德古拉》', zhTW: '《德古拉》', ja: '『ドラキュラ』', en: 'Dracula' },
    { key: 'expectations', tokens: 252176, zh: '《远大前程》', zhTW: '《孤星血淚》', ja: '『大いなる遺産』', en: 'Great Expectations' },
    { key: 'janeeyre', tokens: 256179, zh: '《简·爱》', zhTW: '《簡·愛》', ja: '『ジェイン・エア』', en: 'Jane Eyre' },
    { key: 'republic', tokens: 279539, zh: '《理想国》', zhTW: '《理想國》', ja: '『国家』', en: 'The Republic' },
    { key: 'crime', tokens: 285009, zh: '《罪与罚》', zhTW: '《罪與罰》', ja: '『罪と罰』', en: 'Crime and Punishment' },
    { key: 'leviathan', tokens: 304696, zh: '《利维坦》', zhTW: '《利維坦》', ja: '『リヴァイアサン』', en: 'Leviathan' },
    { key: 'moby', tokens: 306522, zh: '《白鲸》', zhTW: '《白鯨記》', ja: '『白鯨』', en: 'Moby-Dick' },
    { key: 'darkforest', tokens: 307000, zh: '《三体Ⅱ·黑暗森林》', zhTW: '《三體Ⅱ·黑暗森林》', ja: '『三体II 黒暗森林』', en: 'The Dark Forest' },
    { key: 'deathsend', tokens: 336000, zh: '《三体Ⅲ·死神永生》', zhTW: '《三體Ⅲ·死神永生》', ja: '『三体III 死神永生』', en: "Death's End" },
    { key: 'anna', tokens: 481659, zh: '《安娜·卡列尼娜》', zhTW: '《安娜·卡列尼娜》', ja: '『アンナ・カレーニナ』', en: 'Anna Karenina' },
    { key: 'karamazov', tokens: 487590, zh: '《卡拉马佐夫兄弟》', zhTW: '《卡拉馬佐夫兄弟》', ja: '『カラマーゾフの兄弟』', en: 'The Brothers Karamazov' },
    { key: 'quixote', tokens: 574243, zh: '《堂吉诃德》', zhTW: '《唐吉訶德》', ja: '『ドン・キホーテ』', en: 'Don Quixote' },
    { key: 'lotr', tokens: 625000, zh: '《魔戒》', zhTW: '《魔戒》', ja: '『指輪物語』', en: 'The Lord of the Rings' },
    { key: 'kingdoms', tokens: 638009, zh: '《三国演义》', zhTW: '《三國演義》', ja: '『三国志演義』', en: 'Romance of the Three Kingdoms' },
    { key: 'montecristo', tokens: 651128, zh: '《基督山伯爵》', zhTW: '《基督山恩仇記》', ja: '『モンテ・クリスト伯』', en: 'The Count of Monte Cristo' },
    { key: 'warpeace', tokens: 769001, zh: '《战争与和平》', zhTW: '《戰爭與和平》', ja: '『戦争と平和』', en: 'War and Peace' },
    { key: 'journeywest', tokens: 783200, zh: '《西游记》', zhTW: '《西遊記》', ja: '『西遊記』', en: 'Journey to the West' },
    { key: 'miserables', tokens: 801791, zh: '《悲惨世界》', zhTW: '《悲慘世界》', yue: '《孤星淚》', ja: '『レ・ミゼラブル』', en: 'Les Misérables' },
    { key: 'redchamber', tokens: 903956, zh: '《红楼梦》', zhTW: '《紅樓夢》', ja: '『紅楼夢』', en: 'Dream of the Red Chamber' },
    { key: 'watermargin', tokens: 958242, zh: '《水浒传》', zhTW: '《水滸傳》', ja: '『水滸伝』', en: 'Water Margin' },
    { key: 'ordinary', tokens: 998000, zh: '《平凡的世界》', zhTW: '《平凡的世界》', ja: '『平凡な世界』', en: 'Ordinary World' },
    { key: 'harrypotter', tokens: 1409000, zh: '《哈利·波特》全集', zhTW: '《哈利波特》全集', ja: '『ハリー・ポッター』全巻', en: 'the whole Harry Potter series' },
    { key: 'losttime', tokens: 1647000, zh: '《追忆似水年华》', zhTW: '《追憶似水年華》', ja: '『失われた時を求めて』', en: 'In Search of Lost Time' },
  ];

  function homeBookTitle(book, langOrZh) {
    if (!book) return '';
    const l = resolveLang(langOrZh);
    if (l === 'en') return book.en;
    if (l === 'ja') return book.ja || book.en;
    if (l === 'yue') return book.yue || book.zhTW || book.zh;
    if (l === 'zh-TW') return book.zhTW || book.zh;
    return book.zh;
  }

  function homeRangeLabel(rangeOrId, langOrZh) {
    const r = typeof rangeOrId === 'string' ? (HOME_RANGES.find((x) => x.id === rangeOrId) || HOME_RANGES[0]) : rangeOrId;
    if (!r) return '';
    return pickByLang(r.labels, langOrZh, r.labelZh);
  }

  function pad2(v) {
    return v < 10 ? '0' + v : String(v);
  }

  function homeDayKey(date) {
    const d = date instanceof Date ? date : new Date(date);
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  function homeRangeStart(windowDays, nowDate) {
    if (!windowDays) return null;
    const start = nowDate ? new Date(nowDate.getTime()) : new Date();
    start.setHours(0, 0, 0, 0);
    start.setDate(start.getDate() - (windowDays - 1));
    return homeDayKey(start);
  }

  function formatHomeCount(count) {
    const value = Math.round(Number(count) || 0);
    return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  function formatCompactTokens(count) {
    const value = Number(count) || 0;
    const units = [[1e9, 'B'], [1e6, 'M'], [1e3, 'k']];
    for (let u = 0; u < units.length; u++) {
      const scaled = Math.round((value / units[u][0]) * 10) / 10;
      if (scaled >= 1) return String(scaled) + units[u][1];
    }
    return String(Math.round(value));
  }

  function formatHomeHour(hour, langOrZh) {
    const h = ((Math.floor(Number(hour) || 0) % 24) + 24) % 24;
    const h12 = h % 12 === 0 ? 12 : h % 12;
    const l = resolveLang(langOrZh);
    if (l === 'zh-CN') return (h < 12 ? '上午 ' : '下午 ') + h12 + ' 点';
    if (l === 'zh-TW') return (h < 12 ? '上午 ' : '下午 ') + h12 + ' 點';
    if (l === 'yue') return (h < 12 ? '上晝 ' : '下晝 ') + h12 + ' 點';
    if (l === 'ja') return (h < 12 ? '午前 ' : '午後 ') + h12 + ' 時';
    return h12 + (h < 12 ? ' AM' : ' PM');
  }

  function homeShortDateFormat(langOrZh) {
    const map = { 'zh-CN': 'zh-CN', 'zh-TW': 'zh-TW', yue: 'zh-HK', en: 'en-US', ja: 'ja-JP' };
    return new Intl.DateTimeFormat(map[resolveLang(langOrZh)] || 'en-US', { month: 'short', day: 'numeric' });
  }

  function homeShortDate(format, day) {
    const parts = String(day || '').split('-');
    if (parts.length !== 3) return String(day || '');
    return format.format(new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2])));
  }

  function normalizeSecNanos(sec, nanos) {
    let s = Math.trunc(sec);
    let n = Math.trunc(nanos);
    if (!Number.isFinite(s) || !Number.isFinite(n)) return null;
    if (n >= 1e9 || n < 0) {
      const carry = Math.floor(n / 1e9);
      s += carry;
      n -= carry * 1e9;
    }
    if (s <= 0) return null;
    return { sec: s, nanos: n, ms: s * 1000 + Math.floor(n / 1e6) };
  }

  function tsToSecNanos(ts) {
    if (!ts) return null;
    if (typeof ts === 'bigint') {
      const n = Number(ts);
      if (!Number.isFinite(n) || n <= 0) return null;
      if (n > 1e11) {
        const sec = Math.floor(n / 1000);
        return normalizeSecNanos(sec, Math.round((n - sec * 1000) * 1e6));
      }
      const sec = Math.floor(n);
      return normalizeSecNanos(sec, Math.round((n - sec) * 1e9));
    }
    if (typeof ts === 'number') {
      if (!Number.isFinite(ts) || ts <= 0) return null;
      if (ts > 1e11) {
        const sec = Math.floor(ts / 1000);
        return normalizeSecNanos(sec, Math.round((ts - sec * 1000) * 1e6));
      }
      const sec = Math.floor(ts);
      return normalizeSecNanos(sec, Math.round((ts - sec) * 1e9));
    }
    if (ts instanceof Date) {
      const ms = ts.getTime();
      if (!Number.isFinite(ms) || ms <= 0) return null;
      const sec = Math.floor(ms / 1000);
      return normalizeSecNanos(sec, (ms - sec * 1000) * 1e6);
    }
    if (typeof ts === 'string') {
      const s = ts.trim();
      if (!s) return null;
      const asNum = Number(s);
      if (Number.isFinite(asNum) && asNum > 0) return tsToSecNanos(asNum);
      const parsedMs = Date.parse(s);
      if (!Number.isFinite(parsedMs) || parsedMs <= 0) return null;
      const sec = Math.floor(parsedMs / 1000);
      const fracMatch = /:\d{2}\.(\d+)(?:[zZ]|[+-]\d{2}:?\d{2})?$/.exec(s);
      if (fracMatch) {
        const nanos = Number(fracMatch[1].slice(0, 9).padEnd(9, '0'));
        if (Number.isFinite(nanos)) return normalizeSecNanos(sec, nanos);
      }
      return normalizeSecNanos(sec, (parsedMs - sec * 1000) * 1e6);
    }
    if (typeof ts === 'object') {
      const rawSec = Number(ts.seconds || 0);
      const rawNanos = Number(ts.nanos || 0);
      if (!Number.isFinite(rawSec) || rawSec <= 0) return null;
      const sec = Math.trunc(rawSec);
      const fracSecNanos = Math.round((rawSec - sec) * 1e9);
      const nanos = (Number.isFinite(rawNanos) ? Math.trunc(rawNanos) : 0) + fracSecNanos;
      return normalizeSecNanos(sec, nanos);
    }
    return null;
  }

  function compareSecNanos(a, b) {
    if (!a || !b) return 0;
    if (a.sec !== b.sec) return a.sec > b.sec ? 1 : -1;
    if (a.nanos !== b.nanos) return a.nanos > b.nanos ? 1 : -1;
    return 0;
  }

  function tsToMs(ts) {
    const parsed = tsToSecNanos(ts);
    return parsed ? parsed.ms : 0;
  }

  function getStepRealIndex(step, arrIdx, stepOffset = 0) {
    const srcIdx = step?.metadata?.sourceTrajectoryStepInfo?.stepIndex;
    if (typeof srcIdx === 'number' && Number.isInteger(srcIdx) && srcIdx >= 0) return srcIdx;
    return (Number.isInteger(stepOffset) && stepOffset > 0 ? stepOffset : 0) + arrIdx;
  }

  function normalizeAgentStateToTrajectory(agentState, cascadeId = '') {
    if (!agentState || typeof agentState !== 'object') return null;
    if (agentState.response?.trajectory || agentState.trajectory) return agentState;
    const slice = agentState.trajectorySlice && typeof agentState.trajectorySlice === 'object' ? agentState.trajectorySlice : null;
    const steps = Array.isArray(slice?.stepsInSlice)
      ? slice.stepsInSlice
      : Array.isArray(agentState.steps)
      ? agentState.steps
      : [];
    const generatorMetadata = Array.isArray(slice?.generatorMetadatasInSlice)
      ? slice.generatorMetadatasInSlice
      : Array.isArray(agentState.generatorMetadata)
      ? agentState.generatorMetadata
      : [];
    const executorMetadatas = Array.isArray(slice?.executorMetadatasInSlice)
      ? slice.executorMetadatasInSlice
      : Array.isArray(agentState.executorMetadatas)
      ? agentState.executorMetadatas
      : agentState.executorMetadata
      ? [agentState.executorMetadata]
      : [];
    const totalStepsLength = Math.max(steps.length, Number(slice?.totalStepsLength || 0));
    let stepOffset = 0;
    const firstSrcIdx = steps[0]?.metadata?.sourceTrajectoryStepInfo?.stepIndex;
    if (typeof firstSrcIdx === 'number' && Number.isInteger(firstSrcIdx) && firstSrcIdx >= 0) {
      stepOffset = firstSrcIdx;
    } else if (slice?.stepsSlice && typeof slice.stepsSlice.startIndex === 'number' && Number.isFinite(slice.stepsSlice.startIndex)) {
      const start = Math.trunc(slice.stepsSlice.startIndex);
      stepOffset = start < 0 ? Math.max(0, totalStepsLength + start) : start;
    }
    return {
      trajectory: {
        cascadeId: String(cascadeId || agentState.conversationId || slice?.conversationId || ''),
        trajectoryId: String(slice?.trajectoryId || ''),
        metadata: slice?.metadata || agentState.metadata || null,
        steps,
        generatorMetadata,
        executorMetadatas,
        stepOffset,
        totalStepsLength,
        turns: Array.isArray(agentState.turns) ? agentState.turns : [],
        contextWindowUsage: agentState.contextWindowUsage || null,
        agentStatus: Number(agentState.status || 0),
        fullyIdle: typeof agentState.fullyIdle === 'boolean' ? agentState.fullyIdle : undefined,
      },
    };
  }

  function unwrapTrajectoryInput(trajObj) {
    if (!trajObj || typeof trajObj !== 'object') return {};
    if (trajObj.response?.trajectory) return trajObj.response.trajectory;
    if (trajObj.trajectory) return trajObj.trajectory;
    if (trajObj.trajectorySlice) return normalizeAgentStateToTrajectory(trajObj)?.trajectory || {};
    return trajObj;
  }

  const FORBIDDEN_MODEL_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

  function safeModelKey(name) {
    const s = String(name || '').trim();
    return s && !FORBIDDEN_MODEL_KEYS.has(s) ? s : 'unknown';
  }

  function cleanModelName(val, stepMeta, gmEntry) {
    const directDisplay = String(val?.modelDisplayName || '').trim();
    if (directDisplay) return safeModelKey(directDisplay);
    const infoDisplay = String(stepMeta?.modelInfo?.displayName || '').trim();
    const gmPlanName = String(gmEntry?.plannerConfig?.modelName || '').trim();
    if (infoDisplay && gmPlanName) {
      const infoLooksSlug = /^[a-z0-9._-]+$/.test(infoDisplay);
      const gmLooksPretty = /[A-Z\s]/.test(gmPlanName);
      if (infoLooksSlug && gmLooksPretty) return safeModelKey(gmPlanName);
    }
    if (infoDisplay) return safeModelKey(infoDisplay);
    if (gmPlanName) return safeModelKey(gmPlanName);
    const respModel = String(val?.responseModel || stepMeta?.modelInfo?.modelName || '').trim();
    if (respModel) return safeModelKey(respModel);
    if (typeof val?.model === 'string' && val.model.trim() && Number.isNaN(Number(val.model))) {
      return safeModelKey(val.model.trim());
    }
    const modelNum = Number(val?.model || stepMeta?.generatorModel || stepMeta?.requestedModel?.choice?.value || 0);
    if (modelNum) return 'Model #' + modelNum;
    return 'unknown';
  }

  function isSubagentSummary(summary) {
    if (!summary || typeof summary !== 'object') return false;
    const meta = summary.trajectoryMetadata || {};
    return Boolean(meta.parentConversationId) || Number(meta.nestingDepth || 0) > 0;
  }

  function hasHistoricalUsageRecord(rec) {
    if (!rec || typeof rec !== 'object') return false;
    if (Number(rec.calls || 0) > 0) return true;
    return Boolean(rec.days && typeof rec.days === 'object' && Object.keys(rec.days).length > 0);
  }

  function isCloudUsageRecord(rec) {
    return Boolean(rec && (rec.cloud === true || (typeof rec.homeVersion === 'string' && rec.homeVersion.endsWith('|true'))));
  }

  function hasForkOwnSplitRecord(rec) {
    return Boolean(
      rec &&
      typeof rec.forkParentId === 'string' &&
      rec.forkParentId.trim() &&
      rec.ownDays &&
      typeof rec.ownDays === 'object' &&
      !Array.isArray(rec.ownDays)
    );
  }

  function usageRecordTotalTokens(rec) {
    if (!rec || !rec.days || typeof rec.days !== 'object') return 0;
    let total = 0;
    const vals = Object.values(rec.days);
    for (let i = 0; i < vals.length; i += 1) {
      const day = vals[i];
      if (day && typeof day === 'object') total += Number(day.total || 0);
    }
    return total;
  }

  function compareUsageRecordFreshness(incoming, existing) {
    if (!incoming || typeof incoming !== 'object') return existing ? -1 : 0;
    if (!existing || typeof existing !== 'object') return 1;
    const inHas = hasHistoricalUsageRecord(incoming);
    const exHas = hasHistoricalUsageRecord(existing);
    if (inHas !== exHas) return inHas ? 1 : -1;
    const inMod = Number(incoming.lastModifiedSec || 0);
    const exMod = Number(existing.lastModifiedSec || 0);
    if (inMod !== exMod) return inMod > exMod ? 1 : -1;
    const inCalls = Number(incoming.calls || 0);
    const exCalls = Number(existing.calls || 0);
    if (inCalls !== exCalls) return inCalls > exCalls ? 1 : -1;
    const inTokens = usageRecordTotalTokens(incoming);
    const exTokens = usageRecordTotalTokens(existing);
    if (inTokens !== exTokens) return inTokens > exTokens ? 1 : -1;
    const inForkSplit = hasForkOwnSplitRecord(incoming);
    const exForkSplit = hasForkOwnSplitRecord(existing);
    if (inForkSplit !== exForkSplit) return inForkSplit ? 1 : -1;
    const inDays = incoming.days && typeof incoming.days === 'object' ? Object.keys(incoming.days).length : 0;
    const exDays = existing.days && typeof existing.days === 'object' ? Object.keys(existing.days).length : 0;
    if (inDays !== exDays) return inDays > exDays ? 1 : -1;
    return 0;
  }

  function isUsageRecordFresher(existing, incoming, opts = {}) {
    const cmp = compareUsageRecordFreshness(incoming, existing);
    return opts && opts.allowEqual ? cmp >= 0 : cmp > 0;
  }

  function getForkParentId(summary, cascadeId = '') {
    if (!summary || typeof summary !== 'object') return '';
    const meta = summary.trajectoryMetadata || {};
    if (meta.isBattleModeFork === true) return '';
    const raw =
      typeof summary.forkParentConversationId === 'string' && summary.forkParentConversationId.trim()
        ? summary.forkParentConversationId.trim()
        : typeof meta.forkParentConversationId === 'string' && meta.forkParentConversationId.trim()
        ? meta.forkParentConversationId.trim()
        : '';
    if (!raw) return '';
    const selfId = String(cascadeId || '').trim();
    return selfId && raw === selfId ? '' : raw;
  }

  // Extract a compact, JSON-serializable per-conversation usage record for caching.
  function analyzeTrajectoryForUsage(trajObj, summaryObj, cascadeId) {
    const t = unwrapTrajectoryInput(trajObj);
    const effectiveCascadeId = String(cascadeId || t.cascadeId || '');
    const forkParentId = getForkParentId(summaryObj, effectiveCascadeId);
    const steps = Array.isArray(t.steps) ? t.steps : [];
    const gmList = Array.isArray(t.generatorMetadata) ? t.generatorMetadata : [];
    const stepOffset = Number.isInteger(t.stepOffset) && t.stepOffset > 0 ? t.stepOffset : 0;
    const totalStepsLength = Math.max(steps.length, Number(t.totalStepsLength || 0));
    const stepTime = new Map();
    const stepTimeByRealIdx = new Map();
    for (let i = 0; i < steps.length; i++) {
      const tsObj = tsToSecNanos(steps[i]?.metadata?.createdAt);
      if (tsObj) {
        stepTime.set(i, tsObj);
        stepTimeByRealIdx.set(getStepRealIndex(steps[i], i, stepOffset), tsObj);
      }
    }
    const gmByStepIdx = new Map();
    for (let i = 0; i < gmList.length; i++) {
      const sIndices = Array.isArray(gmList[i]?.stepIndices) ? gmList[i].stepIndices : [];
      for (let k = 0; k < sIndices.length; k++) {
        if (!gmByStepIdx.has(sIndices[k])) gmByStepIdx.set(sIndices[k], gmList[i]);
      }
    }
    const createdTs = tsToSecNanos(summaryObj?.createdTime) || tsToSecNanos(t?.metadata?.createdAt);
    const createdMs = createdTs ? createdTs.ms : 0;
    const lastMs = tsToMs(summaryObj?.lastModifiedTime) || 0;
    const fallbackMs = lastMs || createdMs || 0;
    const canInterpolateGm =
      !forkParentId &&
      steps.length === 0 &&
      gmList.length > 1 &&
      createdMs > 0 &&
      lastMs > createdMs &&
      lastMs - createdMs <= 365 * 86400000;

    const days = {}; // YYYY-MM-DD -> { calls, input, output, cacheRead, cacheWrite, total, hours: number[24], models: { [id]: { input, output, cacheRead, cacheWrite, total, calls } } }
    const ownDays = {};
    let calls = 0;
    let ownCalls = 0;
    let timedUsageCalls = 0;
    let excludedInheritedCalls = 0;
    const coveredStepIndices = new Set();

    function addBucketSample(targetDays, input, output, cacheRead, cacheWrite, total, ts, modelId) {
      if (!ts) return;
      const d = new Date(ts);
      const dayKey = homeDayKey(d);
      const hour = d.getHours();

      let day = targetDays[dayKey];
      if (!day) {
        day = {
          calls: 0,
          input: 0,
          output: 0,
          cacheRead: 0,
          cacheWrite: 0,
          total: 0,
          hours: new Array(24).fill(0),
          models: {},
        };
        targetDays[dayKey] = day;
      }
      day.calls += 1;
      day.input += input;
      day.output += output;
      day.cacheRead += cacheRead;
      day.cacheWrite += cacheWrite;
      day.total += total;
      day.hours[hour] = (day.hours[hour] || 0) + 1;

      const safeModId = safeModelKey(modelId);
      let mod = Object.prototype.hasOwnProperty.call(day.models, safeModId) ? day.models[safeModId] : null;
      if (!mod) {
        mod = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0, calls: 0 };
        day.models[safeModId] = mod;
      }
      mod.input += input;
      mod.output += output;
      mod.cacheRead += cacheRead;
      mod.cacheWrite += cacheWrite;
      mod.total += total;
      mod.calls += 1;
    }

    function addUsageSample(u, tsMs, modelId, callTs = null) {
      if (!u) return;
      const input = Number(u.inputTokens || 0);
      const cacheRead = Number(u.cacheReadTokens || 0);
      const cacheWrite = Number(u.cacheWriteTokens || 0);
      const output = Number(u.outputTokens || 0);
      const total = input + cacheRead + cacheWrite + output;
      if (total <= 0 && input === 0 && output === 0) return;

      calls += 1;
      addBucketSample(days, input, output, cacheRead, cacheWrite, total, tsMs, modelId);
      if (callTs) timedUsageCalls += 1;
      if (forkParentId && createdTs) {
        if (callTs && compareSecNanos(callTs, createdTs) < 0) {
          excludedInheritedCalls += 1;
        } else {
          ownCalls += 1;
          addBucketSample(ownDays, input, output, cacheRead, cacheWrite, total, callTs ? callTs.ms : tsMs, modelId);
        }
      }
    }

    let gmWithUsageCount = 0;
    let gmWithoutStepIndicesCount = 0;
    for (let i = 0; i < gmList.length; i++) {
      const val = gmList[i]?.metadata?.value || gmList[i]?.chatModel;
      if (!val) continue;
      const u = hasUsageTokens(val.usage) ? val.usage : val.retryInfos?.[val.retryInfos.length - 1]?.usage || val.usage;
      if (!u) continue;
      const sIndices = Array.isArray(gmList[i].stepIndices) ? gmList[i].stepIndices : [];
      if (hasUsageTokens(u)) {
        gmWithUsageCount += 1;
        if (sIndices.length > 0) {
          for (let k = 0; k < sIndices.length; k++) coveredStepIndices.add(sIndices[k]);
        } else {
          gmWithoutStepIndicesCount += 1;
        }
      }
      let callTs = null;
      for (let k = 0; k < sIndices.length; k++) {
        const hit = stepTimeByRealIdx.get(sIndices[k]) || (stepOffset === 0 ? stepTime.get(sIndices[k]) : null);
        if (hit) {
          callTs = hit;
          break;
        }
      }
      if (!callTs) {
        callTs =
          tsToSecNanos(val.createdAt) ||
          tsToSecNanos(val.timestamp) ||
          tsToSecNanos(val.startTime) ||
          tsToSecNanos(gmList[i]?.createdAt);
      }
      const tsMs = callTs
        ? callTs.ms
        : (canInterpolateGm
          ? Math.round(createdMs + ((lastMs - createdMs) * i) / (gmList.length - 1))
          : fallbackMs);
      addUsageSample(u, tsMs, cleanModelName(val, null, gmList[i]), callTs);
    }

    if (gmWithUsageCount === 0 || gmWithoutStepIndicesCount === 0) {
      for (let i = 0; i < steps.length; i++) {
        const st = steps[i];
        if (!st) continue;
        const realIdx = getStepRealIndex(st, i, stepOffset);
        if (coveredStepIndices.has(realIdx) || coveredStepIndices.has(i)) continue;
        const md = st.metadata || st.step?.value?.metadata || {};
        const mu = md.modelUsage;
        if (!hasUsageTokens(mu)) continue;
        const hasPrompt =
          Number(mu.inputTokens || 0) + Number(mu.cacheReadTokens || 0) + Number(mu.cacheWriteTokens || 0) > 0;
        const isCompletedStep = st.status !== 1 && st.status !== 2;
        if (!hasPrompt && !isCompletedStep) continue;
        const callTs = stepTime.get(i) || tsToSecNanos(md.createdAt) || null;
        const tsMs = callTs ? callTs.ms : fallbackMs;
        addUsageSample(mu, tsMs, cleanModelName(mu, md, gmByStepIdx.get(realIdx)), callTs);
      }
    }

    const summaryStepCount = summaryObj?.stepCount !== undefined ? Number(summaryObj.stepCount || 0) : totalStepsLength;
    const hasForkOwnSplit = Boolean(
      forkParentId &&
      createdTs &&
      (calls === 0 ? stepTime.size > 0 : (timedUsageCalls === calls || excludedInheritedCalls > 0))
    );
    const record = {
      cascadeId: effectiveCascadeId,
      stepCount: summaryStepCount > 0 ? summaryStepCount : totalStepsLength,
      summaryStepCount,
      lastModifiedSec: Math.floor(tsSec(summaryObj?.lastModifiedTime)),
      subagent: isSubagentSummary(summaryObj),
      calls,
      days,
    };
    if (forkParentId) {
      record.forkParentId = forkParentId;
      if (hasForkOwnSplit) {
        record.ownCalls = ownCalls;
        record.ownDays = ownDays;
        const cov = getForkInheritedCoverage(record);
        record.inheritedCalls = cov.inheritedCalls;
        record.inheritedTokens = cov.inheritedTokens;
      }
    }
    return record;
  }

  function homeHeatGrid(dayTotalsMap, nowDate) {
    const today = nowDate ? new Date(nowDate.getTime()) : new Date();
    today.setHours(0, 0, 0, 0);
    const start = new Date(today);
    start.setDate(start.getDate() - (HOME_HEAT_WEEKS * 7 - 1));
    start.setDate(start.getDate() - start.getDay());
    const cells = [];
    let peak = 0;
    for (const cursor = new Date(start); cursor <= today; cursor.setDate(cursor.getDate() + 1)) {
      const key = homeDayKey(cursor);
      const tokens = Number(dayTotalsMap[key] || 0);
      if (tokens > peak) peak = tokens;
      cells.push({ date: key, tokens, level: 0 });
    }
    for (let c = 0; c < cells.length; c++) {
      if (cells[c].tokens <= 0 || peak <= 0) continue;
      cells[c].level = Math.max(1, Math.min(HOME_HEAT_STEPS, Math.ceil((cells[c].tokens / peak) * HOME_HEAT_STEPS)));
    }
    return { cells, peak };
  }

  function usageNonNegNum(v) {
    const n = Number(v || 0);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }

  function usageDaysCalls(daysObj) {
    if (!daysObj || typeof daysObj !== 'object' || Array.isArray(daysObj)) return 0;
    let total = 0;
    const vals = Object.values(daysObj);
    for (let j = 0; j < vals.length; j += 1) {
      const day = vals[j];
      if (day && typeof day === 'object') {
        total += usageNonNegNum(day.calls);
      }
    }
    return total;
  }

  function usageDaysTokens(daysObj) {
    if (!daysObj || typeof daysObj !== 'object' || Array.isArray(daysObj)) return 0;
    let total = 0;
    const vals = Object.values(daysObj);
    for (let j = 0; j < vals.length; j += 1) {
      const day = vals[j];
      if (day && typeof day === 'object') {
        total += usageNonNegNum(day.total);
      }
    }
    return total;
  }

  function usageRecordTotalCalls(rec) {
    if (!rec || typeof rec !== 'object') return 0;
    const dayCalls = usageDaysCalls(rec.days);
    if (dayCalls > 0) return dayCalls;
    const raw = Number(rec.calls);
    return Number.isFinite(raw) && raw > 0 ? raw : 0;
  }

  function subtractDayBucket(a, b) {
    if (!a || typeof a !== 'object') return null;
    const hasB = Boolean(b && typeof b === 'object');
    const calls = Math.max(0, usageNonNegNum(a.calls) - (hasB ? usageNonNegNum(b.calls) : 0));
    const input = Math.max(0, usageNonNegNum(a.input) - (hasB ? usageNonNegNum(b.input) : 0));
    const output = Math.max(0, usageNonNegNum(a.output) - (hasB ? usageNonNegNum(b.output) : 0));
    const cacheRead = Math.max(0, usageNonNegNum(a.cacheRead) - (hasB ? usageNonNegNum(b.cacheRead) : 0));
    const cacheWrite = Math.max(0, usageNonNegNum(a.cacheWrite) - (hasB ? usageNonNegNum(b.cacheWrite) : 0));
    const total = Math.max(0, usageNonNegNum(a.total) - (hasB ? usageNonNegNum(b.total) : 0));
    if (calls === 0 && total === 0 && input === 0 && output === 0 && cacheRead === 0 && cacheWrite === 0) {
      return null;
    }

    const hours = new Array(24).fill(0);
    if (Array.isArray(a.hours)) {
      const bHours = hasB && Array.isArray(b.hours) ? b.hours : null;
      for (let h = 0; h < 24; h += 1) {
        hours[h] = Math.max(0, usageNonNegNum(a.hours[h]) - (bHours ? usageNonNegNum(bHours[h]) : 0));
      }
    }

    const models = {};
    if (a.models && typeof a.models === 'object') {
      const bModels = hasB && b.models && typeof b.models === 'object' ? b.models : null;
      for (const [mId, am] of Object.entries(a.models)) {
        if (!am || typeof am !== 'object') continue;
        const bm = bModels && Object.prototype.hasOwnProperty.call(bModels, mId) ? bModels[mId] : null;
        const mc = Math.max(0, usageNonNegNum(am.calls) - (bm ? usageNonNegNum(bm.calls) : 0));
        const mi = Math.max(0, usageNonNegNum(am.input) - (bm ? usageNonNegNum(bm.input) : 0));
        const mo = Math.max(0, usageNonNegNum(am.output) - (bm ? usageNonNegNum(bm.output) : 0));
        const mcr = Math.max(0, usageNonNegNum(am.cacheRead) - (bm ? usageNonNegNum(bm.cacheRead) : 0));
        const mcw = Math.max(0, usageNonNegNum(am.cacheWrite) - (bm ? usageNonNegNum(bm.cacheWrite) : 0));
        const mt = Math.max(0, usageNonNegNum(am.total) - (bm ? usageNonNegNum(bm.total) : 0));
        if (mc > 0 || mt > 0 || mi > 0 || mo > 0 || mcr > 0 || mcw > 0) {
          models[mId] = { input: mi, output: mo, cacheRead: mcr, cacheWrite: mcw, total: mt, calls: mc };
        }
      }
    }

    return { calls, input, output, cacheRead, cacheWrite, total, hours, models };
  }

  function subtractUsageDays(aDays, bDays) {
    const out = {};
    if (!aDays || typeof aDays !== 'object' || Array.isArray(aDays)) return out;
    const hasB = Boolean(bDays && typeof bDays === 'object' && !Array.isArray(bDays));
    for (const [dk, aDay] of Object.entries(aDays)) {
      const bDay = hasB && Object.prototype.hasOwnProperty.call(bDays, dk) ? bDays[dk] : null;
      const diff = subtractDayBucket(aDay, bDay);
      if (diff) out[dk] = diff;
    }
    return out;
  }

  function getForkInheritedCoverage(rec) {
    if (!rec || typeof rec !== 'object' || !rec.days || typeof rec.days !== 'object' || Array.isArray(rec.days)) {
      return { hasOwn: false, inheritedDays: null, inheritedCalls: 0, inheritedTokens: 0 };
    }
    const hasOwn = Boolean(rec.ownDays && typeof rec.ownDays === 'object' && !Array.isArray(rec.ownDays));
    if (!hasOwn) {
      return { hasOwn: false, inheritedDays: null, inheritedCalls: 0, inheritedTokens: 0 };
    }
    const inheritedDays = subtractUsageDays(rec.days, rec.ownDays);
    return {
      hasOwn: true,
      inheritedDays,
      inheritedCalls: usageDaysCalls(inheritedDays),
      inheritedTokens: usageDaysTokens(inheritedDays),
    };
  }

  function getLaggingForkParentDeficits(records) {
    const deficits = new Map();
    if (!records) return deficits;
    const list = Array.isArray(records) ? records : Array.from(records);
    const byId = new Map();
    for (let i = 0; i < list.length; i += 1) {
      const rec = list[i];
      if (!rec || typeof rec !== 'object') continue;
      const id = typeof rec.cascadeId === 'string' ? rec.cascadeId.trim() : '';
      if (!id) continue;
      const prev = byId.get(id);
      if (!prev || compareUsageRecordFreshness(rec, prev) > 0) {
        byId.set(id, rec);
      }
    }
    for (let i = 0; i < list.length; i += 1) {
      const rec = list[i];
      if (!rec || !rec.days) continue;
      const forkParentId = typeof rec.forkParentId === 'string' ? rec.forkParentId.trim() : '';
      if (!forkParentId || !byId.has(forkParentId)) continue;
      const cov = getForkInheritedCoverage(rec);
      if (!cov.hasOwn || (cov.inheritedCalls <= 0 && cov.inheritedTokens <= 0)) continue;
      const parentRec = byId.get(forkParentId);
      const parentCalls = usageRecordTotalCalls(parentRec);
      const parentTokens = usageDaysTokens(parentRec?.days);
      if (parentCalls < cov.inheritedCalls || parentTokens < cov.inheritedTokens) {
        const prev = deficits.get(forkParentId);
        if (
          !prev ||
          cov.inheritedCalls > prev.inheritedCalls ||
          (cov.inheritedCalls === prev.inheritedCalls && cov.inheritedTokens > prev.inheritedTokens)
        ) {
          deficits.set(forkParentId, {
            parentCalls,
            parentTokens,
            inheritedCalls: cov.inheritedCalls,
            inheritedTokens: cov.inheritedTokens,
            deficitKey: `${parentCalls}:${parentTokens}|${cov.inheritedCalls}:${cov.inheritedTokens}`,
          });
        }
      }
    }
    return deficits;
  }

  function findLaggingForkParents(records) {
    return new Set(getLaggingForkParentDeficits(records).keys());
  }

  function aggregateUsageRollup(records, rangeId, bookPick, zh, nowDate) {
    const list = Array.isArray(records) ? records : [];
    const rangeObj = HOME_RANGES.find((r) => r.id === rangeId) || HOME_RANGES[0];
    const start = homeRangeStart(rangeObj.days, nowDate);
    const inRange = (dateStr) => start === null || dateStr >= start;

    let totalTokens = 0;
    let totalCalls = 0;
    const sessionSet = new Set();
    const activeDaySet = new Set();
    const hourCounts = new Array(24).fill(0);
    const modelTotals = {}; // modelId -> { id, input, output, cacheRead, cacheWrite, tokens, calls, sessions: Set }
    const allDayTotals = {}; // full calendar day -> tokens (heat grid shows 26 weeks always)
    const allDayModels = {}; // full calendar day -> { modelId: tokens } (chart shows 30d/7d)

    // Deduplicate inherited parent calls on forked conversations when the parent (or a
    // deterministically selected sibling fork) is already present in the rollup.
    const presentIds = new Set();
    const presentRecById = new Map();
    for (let i = 0; i < list.length; i++) {
      const rec = list[i];
      if (!rec || !rec.days) continue;
      const id = typeof rec.cascadeId === 'string' ? rec.cascadeId.trim() : '';
      if (id && (Number(rec.calls || 0) > 0 || Object.keys(rec.days).length > 0)) {
        presentIds.add(id);
        const prev = presentRecById.get(id);
        if (!prev || compareUsageRecordFreshness(rec, prev) > 0) {
          presentRecById.set(id, rec);
        }
      }
    }

    // For missing parents, deterministically pick ONE sibling representative per forkParentId
    // to contribute full `days` (independent of input array order).
    // Rank primarily by covered inherited history (`inheritedCalls` desc -> `inheritedTokens` desc),
    // skipping zero-usage records. Prefer an unsplit sibling only on an exact inherited tie so an
    // unsplit sibling covering the same parent history prevents double-counting without ever
    // letting a zero-call or shorter unsplit sibling drop a longer split sibling's history.
    const missingParentBest = new Map();
    // For present parents whose local cache lags behind a forked child's inherited history,
    // deterministically select ONE best split inherited representative per forkParentId.
    const presentParentBestInherited = new Map();
    for (let i = 0; i < list.length; i++) {
      const rec = list[i];
      if (!rec || !rec.days) continue;
      const forkParentId = typeof rec.forkParentId === 'string' ? rec.forkParentId.trim() : '';
      if (!forkParentId) continue;
      const hasOwn = Boolean(rec.ownDays && typeof rec.ownDays === 'object' && !Array.isArray(rec.ownDays));
      const isUnsplit = !hasOwn;
      const totalCallsRec = usageRecordTotalCalls(rec);
      const totalTokensRec = usageDaysTokens(rec.days);
      if (totalCallsRec <= 0 && totalTokensRec <= 0) continue;
      const id = typeof rec.cascadeId === 'string' ? rec.cascadeId.trim() : '';

      if (presentIds.has(forkParentId)) {
        if (!isUnsplit) {
          const cov = getForkInheritedCoverage(rec);
          if (cov.inheritedCalls <= 0 && cov.inheritedTokens <= 0) continue;
          const cand = {
            inheritedDays: cov.inheritedDays,
            inheritedCalls: cov.inheritedCalls,
            inheritedTokens: cov.inheritedTokens,
            totalCalls: totalCallsRec,
            id,
          };
          const prev = presentParentBestInherited.get(forkParentId);
          const better =
            !prev ||
            cand.inheritedCalls > prev.inheritedCalls ||
            (cand.inheritedCalls === prev.inheritedCalls && (
              cand.inheritedTokens > prev.inheritedTokens ||
              (cand.inheritedTokens === prev.inheritedTokens && (
                cand.totalCalls > prev.totalCalls ||
                (cand.totalCalls === prev.totalCalls && cand.id < prev.id)
              ))
            ));
          if (better) presentParentBestInherited.set(forkParentId, cand);
        }
        continue;
      }

      const cov = hasOwn ? getForkInheritedCoverage(rec) : null;
      const inheritedCalls = cov ? cov.inheritedCalls : totalCallsRec;
      const inheritedTokens = cov ? cov.inheritedTokens : totalTokensRec;
      const cand = { idx: i, isUnsplit, inheritedCalls, inheritedTokens, totalCalls: totalCallsRec, id };
      const prev = missingParentBest.get(forkParentId);
      const better =
        !prev ||
        cand.inheritedCalls > prev.inheritedCalls ||
        (cand.inheritedCalls === prev.inheritedCalls && (
          cand.inheritedTokens > prev.inheritedTokens ||
          (cand.inheritedTokens === prev.inheritedTokens && (
            (cand.isUnsplit !== prev.isUnsplit && cand.isUnsplit) ||
            (cand.isUnsplit === prev.isUnsplit && (
              cand.totalCalls > prev.totalCalls ||
              (cand.totalCalls === prev.totalCalls && cand.id < prev.id)
            ))
          ))
        ));
      if (better) missingParentBest.set(forkParentId, cand);
    }

    // For each present parent P:
    // - If a split child's inherited history exceeds P's cached totals, upgrade P's
    //   contributed days to bestSplit.inheritedDays (preserving P's session attribution
    //   and avoiding stale fallback dates / cross-model clamping corruption).
    // - Record P's effective full history (ancestors up through P) in effectiveParentFullDays
    //   so any unsplit child of P subtracts P's effective full history instead of skipping P
    //   or double-counting shared ancestor calls.
    const parentReplaceDaysById = new Map();
    const effectiveParentFullDays = new Map();
    for (const [parentId, parentRec] of presentRecById.entries()) {
      if (!parentRec || !parentRec.days) continue;
      const parentCalls = usageRecordTotalCalls(parentRec);
      const parentTokens = usageDaysTokens(parentRec.days);
      const bestSplit = presentParentBestInherited.get(parentId) || null;
      if (bestSplit && (parentCalls < bestSplit.inheritedCalls || parentTokens < bestSplit.inheritedTokens)) {
        parentReplaceDaysById.set(parentId, bestSplit.inheritedDays);
        effectiveParentFullDays.set(parentId, bestSplit.inheritedDays);
      } else {
        effectiveParentFullDays.set(parentId, parentRec.days);
      }
    }

    const accumulateDays = (recDays, sessionId, isSubagent) => {
      let countedSessionInRange = false;
      const dayKeys = Object.keys(recDays);
      for (let d = 0; d < dayKeys.length; d++) {
        const dk = dayKeys[d];
        const day = recDays[dk];
        if (!day) continue;
        const dTotal = Number(day.total || 0);
        allDayTotals[dk] = (allDayTotals[dk] || 0) + dTotal;

        if (day.models) {
          if (!allDayModels[dk]) allDayModels[dk] = {};
          for (const [mId, mData] of Object.entries(day.models)) {
            allDayModels[dk][mId] = (allDayModels[dk][mId] || 0) + Number(mData.total || 0);
          }
        }

        if (!inRange(dk)) continue;
        if (dTotal > 0 || (day.calls || 0) > 0) {
          activeDaySet.add(dk);
          if (!isSubagent && !countedSessionInRange) {
            sessionSet.add(sessionId);
            countedSessionInRange = true;
          }
        }
        totalTokens += dTotal;
        totalCalls += Number(day.calls || 0);
        if (Array.isArray(day.hours)) {
          for (let h = 0; h < 24; h++) {
            hourCounts[h] += Number(day.hours[h] || 0);
          }
        }
        if (day.models) {
          for (const [mId, mData] of Object.entries(day.models)) {
            let entry = modelTotals[mId];
            if (!entry) {
              entry = {
                id: mId,
                input: 0,
                output: 0,
                cacheRead: 0,
                cacheWrite: 0,
                tokens: 0,
                calls: 0,
                sessionsSet: new Set(),
              };
              modelTotals[mId] = entry;
            }
            entry.input += Number(mData.input || 0);
            entry.output += Number(mData.output || 0);
            entry.cacheRead += Number(mData.cacheRead || 0);
            entry.cacheWrite += Number(mData.cacheWrite || 0);
            entry.tokens += Number(mData.total || 0);
            entry.calls += Number(mData.calls || 0);
            if (!isSubagent) entry.sessionsSet.add(sessionId);
          }
        }
      }
    };

    for (let i = 0; i < list.length; i++) {
      const rec = list[i];
      if (!rec || !rec.days) continue;
      const id = typeof rec.cascadeId === 'string' ? rec.cascadeId.trim() : '';
      const forkParentId = typeof rec.forkParentId === 'string' ? rec.forkParentId.trim() : '';
      const hasOwn = Boolean(rec.ownDays && typeof rec.ownDays === 'object' && !Array.isArray(rec.ownDays));
      const replaceDays = id && presentRecById.get(id) === rec ? parentReplaceDaysById.get(id) : null;

      // Step 1: Determine rec's effective full days (upgraded by replaceDays if rec is a lagging parent).
      let recDays = replaceDays || rec.days;

      // Step 2: Deduplicate rec against its parent (or missing-parent representative).
      if (forkParentId) {
        if (hasOwn) {
          const rep = missingParentBest.get(forkParentId);
          if (presentIds.has(forkParentId) || (rep && rep.idx !== i)) {
            if (replaceDays) {
              const ownCov = getForkInheritedCoverage(rec);
              recDays = subtractUsageDays(replaceDays, ownCov.inheritedDays);
            } else {
              recDays = rec.ownDays;
            }
          }
        } else if (presentIds.has(forkParentId)) {
          const parentFullDays = effectiveParentFullDays.get(forkParentId);
          if (parentFullDays) {
            recDays = subtractUsageDays(recDays, parentFullDays);
          }
        }
      }
      accumulateDays(recDays, id || String(i), Boolean(rec.subagent));
    }

    let bestHour = 0;
    let hourSum = 0;
    for (let h = 0; h < 24; h++) {
      hourSum += hourCounts[h];
      if (hourCounts[h] > hourCounts[bestHour]) bestHour = h;
    }
    const peakHour = hourSum > 0 ? formatHomeHour(bestHour, zh) : null;

    const models = Object.values(modelTotals)
      .map((m) => ({
        id: m.id,
        input: m.input,
        output: m.output,
        cacheRead: m.cacheRead,
        cacheWrite: m.cacheWrite,
        tokens: m.tokens,
        calls: m.calls,
        sessions: m.sessionsSet.size,
      }))
      .sort((a, b) => b.tokens - a.tokens || b.calls - a.calls || a.id.localeCompare(b.id));

    const favModel = models.length > 0 ? models[0].id : null;

    // Book comparison
    let funBook = null;
    if (totalTokens > 0) {
      const pick = typeof bookPick === 'number' && Number.isFinite(bookPick) ? Math.max(0, Math.min(0.999999, bookPick)) : 0.07;
      let idx = Math.min(HOME_BOOKS.length - 1, Math.floor(pick * HOME_BOOKS.length));
      while (idx >= 0 && totalTokens < HOME_BOOKS[idx].tokens) idx -= 1;
      if (idx >= 0) {
        const book = HOME_BOOKS[idx];
        const count = Math.max(1, Math.round(totalTokens / book.tokens));
        const l = resolveLang(zh);
        const title = homeBookTitle(book, l);
        const cntStr = formatHomeCount(count);
        if (l === 'zh-CN') funBook = `你的 Token 用量相当于 ${cntStr} 本${title}。`;
        else if (l === 'zh-TW') funBook = `您的 Token 用量相當於 ${cntStr} 本${title}。`;
        else if (l === 'yue') funBook = `你用咗嘅 Token 相當於 ${cntStr} 本${title}。`;
        else if (l === 'ja') funBook = `消費トークン数は${title} ${cntStr} 冊分に相当します。`;
        else funBook = `You've used ~${cntStr}× the tokens in ${title}.`;
      }
    }

    // Chart columns (last 30d or 7d)
    const chartSpan = rangeObj.days > 0 && rangeObj.days < HOME_CHART_DAYS ? rangeObj.days : HOME_CHART_DAYS;
    const chartStart = homeRangeStart(chartSpan, nowDate);
    const modelDays = Object.keys(allDayModels)
      .filter((dk) => dk >= chartStart)
      .sort()
      .map((dk) => ({ date: dk, models: allDayModels[dk] }));

    return {
      sessions: sessionSet.size,
      calls: totalCalls,
      tokens: totalTokens,
      activeDays: activeDaySet.size,
      peakHour,
      model: favModel,
      grid: homeHeatGrid(allDayTotals, nowDate),
      funBook,
      models,
      modelDays,
    };
  }

  function axisMax(peak) {
    if (!(peak > 0)) return 0;
    const magnitude = Math.pow(10, Math.floor(Math.log(peak) / Math.LN10));
    const scaled = peak / magnitude;
    const step = scaled <= 1 ? 1 : scaled <= 2 ? 2 : scaled <= 2.5 ? 2.5 : scaled <= 5 ? 5 : 10;
    return step * magnitude;
  }

  function homeChartTicks(widths, axisWidth, gap = 8, columnGap = 2) {
    const count = widths.length;
    if (count === 0 || !(axisWidth > 0)) return [];
    const column = (axisWidth - columnGap * (count - 1)) / count;
    if (!(column > 0)) return [];
    let widest = 0;
    for (let i = 0; i < count; i++) {
      if (widths[i] > widest) widest = widths[i];
    }
    const edgeShift = Math.max(0, widest / 2 - column / 2);
    let step = 1;
    while (step < count && step * (column + columnGap) < widest + gap + edgeShift) step += 1;
    const boxes = [];
    for (let i = count - 1; i >= 0; i -= step) {
      const width = widths[i];
      const centre = i * (column + columnGap) + column / 2;
      const left = Math.min(Math.max(centre - width / 2, 0), Math.max(axisWidth - width, 0));
      boxes.unshift({ index: i, left });
    }
    const kept = [];
    for (let i = boxes.length - 1; i >= 0; i--) {
      const box = boxes[i];
      const next = kept[0];
      if (next === undefined || box.left + widths[box.index] + gap <= next.left) kept.unshift(box);
    }
    return kept;
  }

  function createHomeModelColours() {
    const assigned = new Map();
    function preferred(id) {
      let hash = 2166136261;
      for (let i = 0; i < id.length; i++) hash = Math.imul(hash ^ id.charCodeAt(i), 16777619);
      return (hash >>> 0) % HOME_MODEL_COLOUR_COUNT;
    }
    return function assign(ids) {
      const unique = Array.from(new Set(ids)).sort();
      const out = {};
      for (let i = 0; i < unique.length; i++) {
        const id = unique[i];
        if (assigned.has(id)) {
          out[id] = assigned.get(id);
          continue;
        }
        const used = new Set(assigned.values());
        let colour = preferred(id);
        while (used.size < HOME_MODEL_COLOUR_COUNT && used.has(colour)) {
          colour = (colour + 1) % HOME_MODEL_COLOUR_COUNT;
        }
        assigned.set(id, colour);
        out[id] = colour;
      }
      return out;
    };
  }

  function durSec(d) {
    if (!d) return 0;
    if (typeof d === 'number') return Number.isFinite(d) && d > 0 ? d : 0;
    if (typeof d === 'string') {
      const m = /^\s*(-?\d+(?:\.\d+)?)s?\s*$/i.exec(d);
      return m ? Math.max(0, Number(m[1])) : 0;
    }
    return Number(d.seconds || 0) + Number(d.nanos || 0) / 1e9;
  }

  function tsSec(ts) {
    if (!ts) return 0;
    if (typeof ts === 'bigint') {
      const n = Number(ts);
      return Number.isFinite(n) && n > 0 ? (n > 1e11 ? n / 1000 : n) : 0;
    }
    if (typeof ts === 'number') return Number.isFinite(ts) && ts > 0 ? (ts > 1e11 ? ts / 1000 : ts) : 0;
    if (ts instanceof Date) return Number.isFinite(ts.getTime()) && ts.getTime() > 0 ? ts.getTime() / 1000 : 0;
    if (typeof ts === 'string') {
      const s = ts.trim();
      if (!s) return 0;
      const asNum = Number(s);
      if (Number.isFinite(asNum) && asNum > 0) return asNum > 1e11 ? asNum / 1000 : asNum;
      const parsed = Date.parse(s);
      return Number.isFinite(parsed) && parsed > 0 ? parsed / 1000 : 0;
    }
    const sec = Number(ts.seconds || 0) + Number(ts.nanos || 0) / 1e9;
    return Number.isFinite(sec) && sec > 0 ? sec : 0;
  }

  function fmtK(n) {
    const v = Number(n) || 0;
    if (v >= 1000000) return (v / 1000000).toFixed(2) + 'M';
    if (v >= 1000) return (v / 1000).toFixed(1) + 'K';
    return String(Math.round(v));
  }

  function fmtInt(n) {
    return (Number(n) || 0).toLocaleString();
  }

  function fmtPct(p, digits = 1) {
    const v = Number(p) || 0;
    return v.toFixed(digits) + '%';
  }

  function fmtSec(s) {
    const v = Number(s) || 0;
    if (v <= 0) return '—';
    if (v < 1) return Math.round(v * 1000) + 'ms';
    return v.toFixed(1) + 's';
  }

  function fmtResetTime(tsSeconds, langOrZh, nowSec) {
    const now = typeof nowSec === 'number' ? nowSec : Date.now() / 1000;
    const sec = Number(tsSeconds || 0) - now;
    const l = resolveLang(langOrZh);
    if (sec <= 0) {
      return pickByLang({ 'zh-CN': '即将刷新', 'zh-TW': '即將重設', yue: '就嚟重設', en: 'Refreshing', ja: '間もなく更新' }, l);
    }
    const d = Math.floor(sec / 86400);
    const h = Math.floor((sec % 86400) / 3600);
    const m = Math.floor((sec % 3600) / 60);
    if (l === 'zh-CN') return d > 0 ? `${d}天${h}小时` : h > 0 ? `${h}小时${m}分` : `${Math.max(1, m)}分钟`;
    if (l === 'zh-TW') return d > 0 ? `${d}天${h}小時` : h > 0 ? `${h}小時${m}分` : `${Math.max(1, m)}分鐘`;
    if (l === 'yue') return d > 0 ? `${d}日${h}個鐘` : h > 0 ? `${h}個鐘${m}分` : `${Math.max(1, m)}分鐘`;
    if (l === 'ja') return d > 0 ? `${d}日${h}時間` : h > 0 ? `${h}時間${m}分` : `${Math.max(1, m)}分`;
    if (d > 0) return `${d}d ${h}h`;
    if (h > 0) return `${h}h ${m}m`;
    return `${Math.max(1, m)}m`;
  }

  function fmtCompactResetTime(tsSeconds, nowSec) {
    const now = typeof nowSec === 'number' ? nowSec : Date.now() / 1000;
    const ts = Number(tsSeconds || 0);
    const sec = ts - now;
    if (!Number.isFinite(ts) || ts <= 0 || !Number.isFinite(sec) || sec <= 0) return '';
    const d = Math.floor(sec / 86400);
    const h = Math.floor((sec % 86400) / 3600);
    const m = Math.floor((sec % 3600) / 60);
    if (d > 0) return h > 0 ? `${d}d${h}h` : `${d}d`;
    if (h > 0) return m > 0 ? `${h}h${m}m` : `${h}h`;
    return `${Math.max(1, m)}m`;
  }

  // Estimate tokens for live draft text in the input box
  function estimateTextTokens(text) {
    if (!text) return { tokens: 0, chars: 0, cjk: 0 };
    const clean = String(text);
    const chars = [...clean].length;
    if (!chars) return { tokens: 0, chars: 0, cjk: 0 };
    const cjkMatches = clean.match(/[\u3400-\u9fff\uf900-\ufaff\u3000-\u303f\uff00-\uffef]/g);
    const cjk = cjkMatches ? cjkMatches.length : 0;
    const rest = Math.max(0, clean.length - cjk);
    // Gemini / Claude tokenizer empirical ratio: ~0.68 tok/CJK char, ~0.27 tok/ASCII char
    const tokens = Math.max(1, Math.round(cjk * 0.68 + rest * 0.27));
    return { tokens, chars, cjk };
  }

  function hasUsageTokens(obj) {
    return Boolean(
      obj &&
        (Number(obj.inputTokens || 0) > 0 ||
          Number(obj.outputTokens || 0) > 0 ||
          Number(obj.cacheReadTokens || 0) > 0 ||
          Number(obj.cacheWriteTokens || 0) > 0)
    );
  }

  function isChatContextMessageKind(kind) {
    // Accept both breakdown enum names (CONTEXT_SUMMARY) and step cases (contextSummary).
    const k = String(kind || '').trim().replace(/_/g, '').toUpperCase();
    return k === 'USERINPUT' || k === 'PLANNERRESPONSE' || k === 'CHECKPOINT' || k === 'CONTEXTSUMMARY' || k === 'SYSTEMMESSAGE';
  }

  function isUserTurnBoundary(step) {
    if (!step || typeof step !== 'object') return false;
    if (step?.step?.case === 'userInput') return true;
    const t = String(step.type || '').trim().toUpperCase();
    if (t === 'CORTEX_STEP_TYPE_USER_INPUT' || t === 'USER_INPUT') return true;
    return Boolean(step.userInput && typeof step.userInput === 'object');
  }

  function cleanUserPromptText(raw) {
    if (!raw) return '';
    let s = String(raw);
    const reqMatch = s.match(/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/i);
    if (reqMatch && reqMatch[1]) {
      s = reqMatch[1];
    } else {
      s = s
        .replace(/<CONTEXT_SUMMARY>[\s\S]*?<\/CONTEXT_SUMMARY>/gi, ' ')
        .replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/gi, ' ')
        .replace(/<SYSTEM_MESSAGE>[\s\S]*?<\/SYSTEM_MESSAGE>/gi, ' ');
    }
    return s.replace(/\s+/g, ' ').trim();
  }

  function extractUserPromptText(step) {
    if (!step || typeof step !== 'object') return '';
    const v = step.step?.value || (typeof step.userInput === 'object' ? step.userInput : null) || {};
    let raw = '';
    if (typeof v.query === 'string' && v.query.trim()) raw = v.query;
    else if (typeof v.text === 'string' && v.text.trim()) raw = v.text;
    else if (typeof v.userInput === 'string' && v.userInput.trim()) raw = v.userInput;
    else if (typeof step.userInput === 'string' && step.userInput.trim()) raw = step.userInput;
    else if (Array.isArray(v.items) && v.items.length > 0) {
      raw = v.items
        .map((it) => {
          if (typeof it === 'string') return it;
          if (!it || typeof it !== 'object') return '';
          if (typeof it.text === 'string' && it.text) return it.text;
          if (typeof it.query === 'string' && it.query) return it.query;
          if (it.chunk?.case === 'text' && typeof it.chunk.value === 'string') return it.chunk.value;
          const scopeContent = it.chunk?.value?.scopeItem?.value?.content;
          if (typeof scopeContent === 'string' && scopeContent) return scopeContent;
          return '';
        })
        .filter(Boolean)
        .join(' ');
    }
    if (!raw && typeof v.userResponse === 'string' && v.userResponse.trim()) {
      raw = v.userResponse;
    }
    return cleanUserPromptText(raw);
  }

  function estimateToolStepTokens(val) {
    if (!val || typeof val !== 'object') return 0;
    const rawOut =
      typeof val.output === 'string' && val.output
        ? val.output
        : typeof val.content === 'string' && val.content
        ? val.content
        : typeof val.result === 'string' && val.result
        ? val.result
        : typeof val.result?.result === 'string' && val.result.result
        ? val.result.result
        : typeof val.result?.stepRenderInfo?.markdown === 'string' && val.result.stepRenderInfo.markdown
        ? val.result.stepRenderInfo.markdown
        : typeof val.combinedOutput === 'string' && val.combinedOutput
        ? val.combinedOutput
        : typeof val.combinedOutput?.full === 'string' && val.combinedOutput.full
        ? val.combinedOutput.full
        : typeof val.combinedOutput?.truncated === 'string' && val.combinedOutput.truncated
        ? val.combinedOutput.truncated
        : typeof val.stdout === 'string' && val.stdout
        ? val.stdout
        : typeof val.summary === 'string' && val.summary
        ? val.summary
        : '';
    if (rawOut) return estimateTextTokens(rawOut).tokens;
    const byteCount = Number(val.lineRangeBytes || val.numBytes || 0);
    if (byteCount > 0) return Math.max(1, Math.round(byteCount / 3.8));
    return 0;
  }

  // Extract live active-conversation metrics, per-call telemetry, breakdown trees,
  // streaming speeds, and budgets for the composer footer, turn badges, and inspector popover.
  function analyzeActiveConversation(trajObj, opts = {}) {
    const t = unwrapTrajectoryInput(trajObj);
    const gmList = Array.isArray(t.generatorMetadata) ? t.generatorMetadata : [];
    const steps = Array.isArray(t.steps) ? t.steps : [];
    const execList = Array.isArray(t.executorMetadatas) ? t.executorMetadatas : [];
    const known = opts.knownLimits || {};
    const cascadeId = String(opts.cascadeId || t.cascadeId || '');
    const stepOffset = Number.isInteger(t.stepOffset) && t.stepOffset > 0 ? t.stepOffset : 0;
    const totalStepsLength = Math.max(steps.length, Number(t.totalStepsLength || 0));

    // Build step index lookup (both array-index & real-index) for tool names, step cases, and slice mapping
    const stepInfoMap = new Map();
    const stepRealIndices = new Array(steps.length);
    const realToArrIdx = new Map();
    let checkpointArrIdx = -1;
    for (let idx = 0; idx < steps.length; idx++) {
      const st = steps[idx];
      const realIdx = getStepRealIndex(st, idx, stepOffset);
      stepRealIndices[idx] = realIdx;
      realToArrIdx.set(realIdx, idx);
      if (!st) continue;
      const stepCase = st.step?.case || 'unknown';
      if (stepCase === 'checkpoint') checkpointArrIdx = idx;
      const val = st.step?.value || {};
      const uri =
        val.absolutePathUri ||
        val.actionSpec?.createFile?.path?.absoluteUri ||
        val.actionSpec?.editFile?.path?.absoluteUri ||
        '';
      const baseName = uri ? decodeURIComponent(uri).replace(/[\\/]+$/, '').split(/[\\/]/).pop() : '';
      let toolName = st.metadata?.toolCall?.name || val.toolCalls?.[0]?.name || '';
      if (!toolName) {
        if (stepCase === 'viewFile') toolName = baseName ? `read_file: ${baseName}` : 'read_file';
        else if (stepCase === 'codeAction') toolName = baseName ? `edit_file: ${baseName}` : 'edit_file';
        else if (stepCase === 'runCommand') toolName = 'run_command';
        else if (stepCase === 'commandStatus') toolName = 'command_status';
        else if (stepCase === 'listDir') toolName = 'list_dir';
        else if (stepCase === 'grep') toolName = 'grep_search';
        else if (stepCase === 'find') toolName = 'find_by_name';
        else if (stepCase === 'searchWeb') toolName = 'search_web';
      } else if (baseName && !toolName.includes(':')) {
        toolName = `${toolName}: ${baseName}`;
      }
      stepInfoMap.set(realIdx, {
        idx: realIdx,
        arrIdx: idx,
        stepCase,
        toolName,
        toolSummary: st.metadata?.toolSummary || '',
        status: st.status,
      });
    }

    const gmByStepIdx = new Map();
    for (let i = 0; i < gmList.length; i++) {
      const sIndices = Array.isArray(gmList[i]?.stepIndices) ? gmList[i].stepIndices : [];
      for (let k = 0; k < sIndices.length; k++) {
        if (!gmByStepIdx.has(sIndices[k])) gmByStepIdx.set(sIndices[k], gmList[i]);
      }
    }

    const resolveArrIdx = (realIdx) => {
      if (realToArrIdx.has(realIdx)) return realToArrIdx.get(realIdx);
      const rel = realIdx - stepOffset;
      return rel >= 0 && rel < steps.length ? rel : -1;
    };

    const visibleCheckpoint = checkpointArrIdx < 0 ? -1 : stepRealIndices[checkpointArrIdx];
    const resolveEffectiveCheckpointIdx = (raw) => {
      const n = Number(raw ?? -1);
      if (!Number.isInteger(n) || n < 0) return -1;
      if (n === 0) {
        const arr0 = resolveArrIdx(0);
        return arr0 >= 0 && steps[arr0]?.step?.case === 'checkpoint' ? 0 : -1;
      }
      return n;
    };
    // The checkpoint step can already have fallen outside the host's steps slice.
    // Its explicit GM index is still a boundary for both prompt totals and token groups.
    const effectiveFinalCheckpointIdx = gmList.reduce((latest, entry) => Math.max(latest,
      resolveEffectiveCheckpointIdx(entry?.metadata?.value?.chatStartMetadata?.checkpointIndex)), visibleCheckpoint);
    const checkpointFloor = effectiveFinalCheckpointIdx < 0 ? -1 :
      stepRealIndices.findLastIndex((index) => index <= effectiveFinalCheckpointIdx);
    // AgentState snapshots need not arrive together with steps. Indexed chat children
    // can establish their window even when no call/explicit checkpoint index is available.
    const lastChatStep = (groups) => {
      let last = -1;
      if (effectiveFinalCheckpointIdx < 0 || !Array.isArray(groups)) return last;
      for (const g of groups) {
        if (!(g?.type === 7 || /message|chat/i.test(g?.name || '')) || !Array.isArray(g.children)) continue;
        for (const c of g.children) {
          const m = /^(\d+):/.exec(c?.name || '');
          if (m) last = Math.max(last, Number(m[1]));
        }
      }
      return last;
    };
    const groupTotal = (groups) => groups.reduce((sum, g) => sum + Number(g?.numTokens || 0), 0);
    // Only call-local evidence belongs on historical turn badges. Keep the
    // conversation-wide fallbacks for the existing HUD and call.contextMax.
    const EFFORT_PAREN_RE =
      /\s*\(\s*(?:xhigh|extra\s*high|very\s*high|high|medium|med|low|minimal|none|thinking|default|fast)\s*\)\s*/gi;
    const normModelKey = (label) => {
      const stripped = String(label || '')
        .replace(EFFORT_PAREN_RE, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();
      return stripped || String(label || '').replace(/\s+/g, ' ').trim().toLowerCase();
    };
    const stepWindowMax = (step, expectedModel) => {
      const md = step?.metadata;
      const inner = step?.step?.value?.metadata;
      const info = md?.modelInfo || inner?.modelInfo;
      const expKey = normModelKey(expectedModel);
      const infoKey = normModelKey(info?.displayName);
      if (expKey && expKey !== 'unknown' && infoKey && expKey !== infoKey) return 0;
      const max = Number(
        md?.contextWindowMetadata?.maxContextTokens ||
        inner?.contextWindowMetadata?.maxContextTokens ||
        info?.maxTokens ||
        0
      );
      return Number.isFinite(max) && max > 0 ? max : 0;
    };
    const callList = [];
    const callArrIndicesMap = new Map();
    let sumInput = 0;
    let sumCacheRead = 0;
    let sumCacheWrite = 0;
    let sumOutput = 0;
    let sumThinking = 0;
    let sumResponse = 0;
    let ttftSum = 0;
    let ttftCount = 0;
    let timedOutputSum = 0;
    let timedStreamSum = 0;
    let latestValidSpeed = 0;
    let peakSpeed = 0;
    let sustainedPeakSpeed = 0;
    let latestCw = null;
    let latestCwMaxTokens = 0;
    let latestCwUsed = 0;
    let snapshotArrIdx = -1;
    let latestModelInfoMaxTokens = 0;
    let latestChatStart = null;
    let latestBreakdown = null;
    let latestBreakdownCheckpointIdx = -1;
    let latestBudgets = null;
    let lastSpeed = 0;
    let lastTtft = 0;
    let activeContextUsed = 0;
    let lastContextStepIdx = -1;
    let prevCheckpointIdx = -1;

    for (let i = 0; i < gmList.length; i++) {
      const val = gmList[i]?.metadata?.value;
      if (!val) continue;
      const lastRetry =
        Array.isArray(val.retryInfos) && val.retryInfos.length
          ? val.retryInfos[val.retryInfos.length - 1]
          : null;
      const u = hasUsageTokens(val.usage) ? val.usage : lastRetry?.usage || val.usage || {};
      const hasCallUsage = hasUsageTokens(u);
      const inp = Number(u.inputTokens || 0);
      const cr = Number(u.cacheReadTokens || 0);
      const cw = Number(u.cacheWriteTokens || 0);
      const out = Number(u.outputTokens || 0);
      const think = Number(u.thinkingOutputTokens || 0);
      const resp = Number(u.responseOutputTokens || Math.max(0, out - think) || 0);

      sumInput += inp;
      sumCacheRead += cr;
      sumCacheWrite += cw;
      sumOutput += out;
      sumThinking += think;
      sumResponse += resp;

      const cs = val.chatStartMetadata;
      const cwMeta = cs?.contextWindowMetadata;
      const stepIndices = Array.isArray(gmList[i].stepIndices) ? gmList[i].stepIndices : [];
      const arrIndices = stepIndices.map(resolveArrIdx).filter((n) => n >= 0);
      const headerCheckpoint = Number(cs?.checkpointIndex ?? -1);
      const groupStep = lastChatStep(cwMeta?.tokenBreakdown?.groups);
      const callAfterCheckpoint = stepIndices.some((n) => n > effectiveFinalCheckpointIdx);
      // Some hosts repeat an earlier chatStartMetadata on a later, valid call.
      // Trust that call's usage, not the old prompt snapshot it happens to carry.
      const currentHeader = effectiveFinalCheckpointIdx < 0 || headerCheckpoint >= effectiveFinalCheckpointIdx ||
        groupStep >= effectiveFinalCheckpointIdx || (callAfterCheckpoint && headerCheckpoint < 0 && groupStep < 0);
      const inCurrentWindow = currentHeader || callAfterCheckpoint;
      if (cs) latestChatStart = cs;
      if (Number(cwMeta?.maxContextTokens || 0) > 0) {
        latestCwMaxTokens = Number(cwMeta.maxContextTokens);
      }
      const ownCwUsed = Number(cwMeta?.estimatedTokensUsed || 0);
      if (currentHeader && ownCwUsed > 0) {
        latestCwUsed = ownCwUsed;
        snapshotArrIdx = resolveArrIdx(groupStep);
      }
      if (currentHeader && cwMeta && (cwMeta.estimatedTokensUsed || cwMeta.maxContextTokens || cwMeta.truncationReason)) {
        latestCw = cwMeta;
      }
      const hasFreshBreakdown = Boolean(cwMeta?.tokenBreakdown?.groups?.length);
      if (currentHeader && hasFreshBreakdown) {
        latestBreakdown = cwMeta.tokenBreakdown;
        latestBreakdownCheckpointIdx = headerCheckpoint;
        if (effectiveFinalCheckpointIdx >= 0 && ownCwUsed <= 0) {
          latestCwUsed = groupTotal(latestBreakdown.groups);
          snapshotArrIdx = Math.max(checkpointFloor, resolveArrIdx(groupStep));
        }
      }
      if (val.customizationTokenBudget || val.rulesTokenBudget) {
        latestBudgets = {
          customizationTokenBudget: Number(val.customizationTokenBudget || 0),
          rulesTokenBudget: Number(val.rulesTokenBudget || 0),
        };
      }

      const callPromptTokens = inp + cr + cw;
      const callCacheHitPct = callPromptTokens > 0 ? (cr / callPromptTokens) * 100 : 0;
      const usageCtxAfterCall = callPromptTokens > 0 ? callPromptTokens + resp : 0;
      const callCtxUsed = Math.max(currentHeader || !callAfterCheckpoint ? ownCwUsed : 0, usageCtxAfterCall);

      const csCheckpointIdx = headerCheckpoint;
      const firstArrIdx = arrIndices.length > 0 ? arrIndices[0] : -1;
      let checkpointBetween = false;
      if (lastContextStepIdx >= 0 && firstArrIdx > lastContextStepIdx) {
        for (let s = lastContextStepIdx + 1; s < firstArrIdx; s++) {
          if (steps[s]?.step?.case === 'checkpoint') {
            checkpointBetween = true;
            break;
          }
        }
      }
      const checkpointOccurred =
        (prevCheckpointIdx >= 0 && csCheckpointIdx >= 0 && csCheckpointIdx !== prevCheckpointIdx) ||
        (csCheckpointIdx > 0 && csCheckpointIdx !== prevCheckpointIdx) ||
        (csCheckpointIdx === 0 && steps[0]?.step?.case === 'checkpoint' && prevCheckpointIdx !== 0) ||
        Number(cwMeta?.truncationReason || 0) > 0 ||
        checkpointBetween;
      if (csCheckpointIdx >= 0) prevCheckpointIdx = csCheckpointIdx;
      // A compaction invalidates the pre-compact breakdown; never let it leak into the new window.
      if (checkpointOccurred && !(currentHeader && hasFreshBreakdown)) {
        latestBreakdown = null;
        latestBreakdownCheckpointIdx = -1;
      }

      if (inCurrentWindow && callCtxUsed > 0) {
        if (
          stepIndices.length > 0 ||
          ownCwUsed > 0 ||
          activeContextUsed === 0 ||
          checkpointOccurred ||
          callCtxUsed >= activeContextUsed
        ) {
          activeContextUsed = callCtxUsed;
          if (arrIndices.length > 0) {
            lastContextStepIdx = arrIndices[arrIndices.length - 1];
          }
        }
      }

      if (!hasCallUsage) continue;

      const stream = durSec(val.streamingDuration) || durSec(lastRetry?.streamingDuration);
      const ttft = durSec(val.timeToFirstToken) || durSec(lastRetry?.timeToFirstToken);
      if (ttft > 0) {
        lastTtft = ttft;
        ttftSum += ttft;
        ttftCount++;
      }
      const speed = stream > 0.05 && out > 0 ? Math.round(out / stream) : 0;
      if (speed > 0) {
        lastSpeed = speed;
        latestValidSpeed = speed;
        timedOutputSum += out;
        timedStreamSum += stream;
        if (speed > peakSpeed) peakSpeed = speed;
        if (stream >= 0.5 && speed > sustainedPeakSpeed) sustainedPeakSpeed = speed;
      }

      const firstStepObj = firstArrIdx >= 0 ? steps[firstArrIdx] : null;
      const lastStepObj = arrIndices.length > 0 ? steps[arrIndices[arrIndices.length - 1]] : firstStepObj;
      const callCreatedAtSec =
        tsSec(val.createdAt) ||
        tsSec(val.timestamp) ||
        tsSec(val.startTime) ||
        tsSec(gmList[i]?.createdAt) ||
        tsSec(firstStepObj?.metadata?.createdAt) ||
        0;
      const callExplicitFinishedAtSec =
        tsSec(val.finishedGeneratingAt) ||
        tsSec(val.completedAt) ||
        tsSec(val.endTime) ||
        tsSec(gmList[i]?.finishedGeneratingAt) ||
        tsSec(gmList[i]?.completedAt) ||
        tsSec(gmList[i]?.endTime) ||
        tsSec(lastStepObj?.metadata?.finishedGeneratingAt) ||
        tsSec(lastStepObj?.metadata?.completedAt) ||
        tsSec(lastStepObj?.metadata?.endTime) ||
        tsSec(firstStepObj?.metadata?.finishedGeneratingAt) ||
        tsSec(firstStepObj?.metadata?.completedAt) ||
        tsSec(firstStepObj?.metadata?.endTime) ||
        0;
      const callDurationSec =
        (Number.isFinite(ttft) && ttft > 0 ? ttft : 0) +
        (Number.isFinite(stream) && stream > 0 ? stream : 0);
      const callFinishedAtSec =
        callExplicitFinishedAtSec > 0
          ? callExplicitFinishedAtSec
          : callCreatedAtSec > 0
          ? callCreatedAtSec + callDurationSec
          : 0;

      const callModelName = cleanModelName(val, firstStepObj?.metadata, gmList[i]);
      const expectedStepModel = val.modelDisplayName || (callModelName !== 'unknown' ? callModelName : '');
      let ownWindowMax = Number(cwMeta?.maxContextTokens || 0);
      if (!Number.isFinite(ownWindowMax) || ownWindowMax <= 0) {
        ownWindowMax = 0;
        for (let j = arrIndices.length - 1; j >= 0 && !(ownWindowMax > 0); j--) {
          ownWindowMax = stepWindowMax(steps[arrIndices[j]], expectedStepModel);
        }
      }
      const callObj = {
        callNumber: callList.length + 1,
        stepIndices,
        createdAtSec: callCreatedAtSec,
        finishedAtSec: callFinishedAtSec,
        stepRange: stepIndices.length
          ? stepIndices.length === 1
            ? `#${stepIndices[0]}`
            : `#${stepIndices[0]}–${stepIndices[stepIndices.length - 1]}`
          : '—',
        modelDisplayName: callModelName,
        responseModel: val.responseModel || '',
        modelId: Number(val.model || 0),
        contextUsed: callCtxUsed,
        contextMax: Number(cwMeta?.maxContextTokens || latestCwMaxTokens || 0),
        ownWindowMax,
        inputTokens: inp,
        cacheReadTokens: cr,
        cacheWriteTokens: cw,
        cacheHitPct: callCacheHitPct,
        outputTokens: out,
        thinkingTokens: think,
        responseTokens: resp,
        ttft,
        stream,
        speed,
        retries: Number(val.retries || 0),
      };
      callList.push(callObj);
      if (arrIndices.length > 0) callArrIndicesMap.set(callObj, arrIndices);
    }

    const reportedCheckpoint = resolveEffectiveCheckpointIdx(latestChatStart?.checkpointIndex);
    if (latestBreakdown && latestBreakdownCheckpointIdx >= 0 && reportedCheckpoint > latestBreakdownCheckpointIdx) {
      latestBreakdown = null;
    }

    // Ingest AgentState.contextWindowUsage if present (live stream or remote future support)
    const cwUsage = t.contextWindowUsage && typeof t.contextWindowUsage === 'object' ? t.contextWindowUsage : null;
    if (cwUsage) {
      if (!latestCwMaxTokens && Number(cwUsage.maxContextTokens || 0) > 0) {
        latestCwMaxTokens = Number(cwUsage.maxContextTokens);
      }
      const groupStep = lastChatStep(cwUsage.tokenGroups);
      const currentSnapshot = effectiveFinalCheckpointIdx < 0 || groupStep >= effectiveFinalCheckpointIdx;
      if (currentSnapshot && !latestCwUsed) {
        latestCwUsed = Number(cwUsage.estimatedTokensUsed || 0);
        if (groupStep >= 0) {
          snapshotArrIdx = resolveArrIdx(groupStep);
          if (!latestCwUsed) latestCwUsed = groupTotal(cwUsage.tokenGroups);
        }
      }
      if (currentSnapshot && !latestBreakdown && Array.isArray(cwUsage.tokenGroups) && cwUsage.tokenGroups.length > 0) {
        latestBreakdown = { groups: cwUsage.tokenGroups };
      }
    }

    // Capture modelInfo.maxTokens across steps (used in remote/cloud mode where contextWindowMetadata is omitted)
    for (let idx = 0; idx < steps.length; idx++) {
      const st = steps[idx];
      if (!st) continue;
      const md = st.metadata || st.step?.value?.metadata;
      if (Number(md?.modelInfo?.maxTokens || 0) > 0) {
        latestModelInfoMaxTokens = Number(md.modelInfo.maxTokens);
      }
    }

    // Step-level modelUsage fallback (Remote/Cloud mode where generatorMetadata[i].metadata is empty {})
    if (callList.length === 0) {
      for (let idx = 0; idx < steps.length; idx++) {
        const st = steps[idx];
        if (!st) continue;
        if (st.step?.case === 'checkpoint') continue;
        const md = st.metadata || st.step?.value?.metadata || {};
        const mu = md.modelUsage;
        if (!hasUsageTokens(mu)) continue;
        const inp = Number(mu.inputTokens || 0);
        const cr = Number(mu.cacheReadTokens || 0);
        const cw = Number(mu.cacheWriteTokens || 0);
        const out = Number(mu.outputTokens || 0);
        const callPromptTokens = inp + cr + cw;
        const isCompletedStep = st.status !== 1 && st.status !== 2;
        if (callPromptTokens === 0 && !isCompletedStep) continue;

        const think = Number(mu.thinkingOutputTokens || 0);
        const resp = Number(mu.responseOutputTokens || Math.max(0, out - think) || 0);

        sumInput += inp;
        sumCacheRead += cr;
        sumCacheWrite += cw;
        sumOutput += out;
        sumThinking += think;
        sumResponse += resp;

        const createdSec = tsSec(md.createdAt);
        const viewableSec = tsSec(md.viewableAt);
        const finSec = tsSec(md.finishedGeneratingAt) || tsSec(md.completedAt) || tsSec(md.endTime);
        const ttft =
          createdSec > 0 && viewableSec > createdSec && viewableSec - createdSec < 600
            ? viewableSec - createdSec
            : 0;
        const stream =
          viewableSec > 0 && finSec > viewableSec && finSec - viewableSec < 3600
            ? finSec - viewableSec
            : 0;
        if (ttft > 0) {
          lastTtft = ttft;
          ttftSum += ttft;
          ttftCount++;
        }
        const speed = stream > 0.05 && out > 0 ? Math.round(out / stream) : 0;
        if (speed > 0) {
          lastSpeed = speed;
          latestValidSpeed = speed;
          timedOutputSum += out;
          timedStreamSum += stream;
          if (speed > peakSpeed) peakSpeed = speed;
          if (stream >= 0.5 && speed > sustainedPeakSpeed) sustainedPeakSpeed = speed;
        }

        const callCacheHitPct = callPromptTokens > 0 ? (cr / callPromptTokens) * 100 : 0;
        const callCtxUsed = callPromptTokens > 0 ? callPromptTokens + resp : 0;
        if (idx > checkpointFloor && callCtxUsed > 0) {
          activeContextUsed = callCtxUsed;
          lastContextStepIdx = idx;
        }

        const realIdx = stepRealIndices[idx];
        const gmEntry = gmByStepIdx.get(realIdx);
        const stepDurationSec =
          (Number.isFinite(ttft) && ttft > 0 ? ttft : 0) +
          (Number.isFinite(stream) && stream > 0 ? stream : 0);
        const callFinishedAtSec =
          finSec > 0
            ? finSec
            : createdSec > 0
            ? createdSec + stepDurationSec
            : 0;
        const stepModelName = cleanModelName(mu, md, gmEntry);
        const callObj = {
          callNumber: callList.length + 1,
          stepIndices: [realIdx],
          createdAtSec: createdSec,
          finishedAtSec: callFinishedAtSec,
          stepRange: `#${realIdx}`,
          modelDisplayName: stepModelName,
          responseModel: md.modelInfo?.modelName || '',
          modelId: Number(mu.model || md.generatorModel || md.requestedModel?.choice?.value || 0),
          contextUsed: callCtxUsed,
          contextMax: Number(latestCwMaxTokens || md.modelInfo?.maxTokens || latestModelInfoMaxTokens || 0),
          ownWindowMax: stepWindowMax(st, stepModelName),
          inputTokens: inp,
          cacheReadTokens: cr,
          cacheWriteTokens: cw,
          cacheHitPct: callCacheHitPct,
          outputTokens: out,
          thinkingTokens: think,
          responseTokens: resp,
          ttft,
          stream,
          speed,
          retries: Array.isArray(md.retryInfos) ? md.retryInfos.length : 0,
        };
        callList.push(callObj);
        callArrIndicesMap.set(callObj, [idx]);
      }
    }

    for (let i = execList.length - 1; i >= 0; i--) {
      const ev = execList[i]?.metadata?.value || execList[i] || {};
      if (!latestBudgets && (ev.customizationTokenBudget || ev.rulesTokenBudget)) {
        latestBudgets = {
          customizationTokenBudget: Number(ev.customizationTokenBudget || 0),
          rulesTokenBudget: Number(ev.rulesTokenBudget || 0),
        };
      }
    }

    const hasAnyStepIndices = callList.some((c) => c.stepIndices.length > 0);
    const lastCoveredArrIdx =
      callList.length === 0
        ? -1
        : hasAnyStepIndices
        ? callList.reduce((mx, c) => {
            const arr = callArrIndicesMap.get(c);
            return arr && arr.length ? Math.max(mx, ...arr) : mx;
          }, -1)
        : steps.length - 1;
    // A checkpoint can arrive before any call in its window. Start with just its
    // summary and known fixed costs, then measure/estimate steps strictly after it.
    if (effectiveFinalCheckpointIdx >= 0 && latestCwUsed > 0 &&
        (!activeContextUsed || (lastContextStepIdx >= 0 && snapshotArrIdx > lastContextStepIdx))) {
      activeContextUsed = latestCwUsed;
      lastContextStepIdx = snapshotArrIdx;
    }
    const needsCheckpointBaseline = effectiveFinalCheckpointIdx >= 0 && !activeContextUsed;
    let summaryTokens = 0;
    if (needsCheckpointBaseline) {
      const value = visibleCheckpoint === effectiveFinalCheckpointIdx ? steps[checkpointArrIdx]?.step?.value || {} : {};
      const summary = [value.summary, value.contextSummary, value.summaryText, value.text, value.content]
        .find((v) => typeof v === 'string' && v);
      summaryTokens = estimateTextTokens(summary).tokens;
      activeContextUsed = Number(known.sysTokens || 0) + Number(known.toolsTokens || 0) + summaryTokens;
    }
    let lastMeasuredStepIdx = Math.max(checkpointFloor, lastContextStepIdx, lastCoveredArrIdx);
    if (needsCheckpointBaseline) lastMeasuredStepIdx = checkpointFloor;
    else if (effectiveFinalCheckpointIdx >= 0 && lastContextStepIdx >= checkpointFloor) lastMeasuredStepIdx = lastContextStepIdx;

    for (let idx = lastMeasuredStepIdx + 1; idx < steps.length; idx++) {
      const st = steps[idx];
      if (!st) continue;
      const mu = st.metadata?.modelUsage || st.step?.value?.metadata?.modelUsage;
      if (!mu) continue;
      const sInp = Number(mu.inputTokens || 0);
      const sCr = Number(mu.cacheReadTokens || 0);
      const sCw = Number(mu.cacheWriteTokens || 0);
      const sOut = Number(mu.outputTokens || 0);
      const sThink = Number(mu.thinkingOutputTokens || 0);
      const sResp = Number(mu.responseOutputTokens || Math.max(0, sOut - sThink) || 0);
      if (sInp + sCr + sCw > 0) {
        activeContextUsed = sInp + sCr + sCw + sResp;
        summaryTokens = 0; // included in the measured prompt
        lastMeasuredStepIdx = idx;
      }
    }

    let pendingStepTokens = 0;
    for (let idx = lastMeasuredStepIdx + 1; idx < steps.length; idx++) {
      const st = steps[idx];
      if (!st) continue;
      const sc = st.step?.case || '';
      const val = st.step?.value || {};
      if (isUserTurnBoundary(st)) {
        const q = extractUserPromptText(st);
        if (q) pendingStepTokens += estimateTextTokens(q).tokens;
      } else if (sc === 'plannerResponse') {
        const tcText = Array.isArray(val.toolCalls)
          ? val.toolCalls.map((tc) => `${tc.name || ''}${tc.argumentsJson || ''}`).join('')
          : '';
        const visText = `${val.response || ''}${tcText}`;
        const muOut = Number(st.metadata?.modelUsage?.outputTokens || 0);
        const muThink = Number(st.metadata?.modelUsage?.thinkingOutputTokens || 0);
        const estVis = visText ? estimateTextTokens(visText).tokens : 0;
        pendingStepTokens += Math.max(Math.max(0, muOut - muThink), estVis);
      } else if (sc && !isChatContextMessageKind(sc)) {
        const estTool = estimateToolStepTokens(val);
        if (estTool > 0) pendingStepTokens += estTool;
      }
    }
    if (pendingStepTokens > 0) {
      if (activeContextUsed > 0 || needsCheckpointBaseline) {
        activeContextUsed += pendingStepTokens;
      } else if (callList.length === 0) {
        activeContextUsed = Number(known.sysTokens || 0) + Number(known.toolsTokens || 0) + pendingStepTokens;
      }
    }

    const maxContextTokens =
      latestCwMaxTokens ||
      latestModelInfoMaxTokens ||
      Number(known.maxContextTokens || 0) ||
      256000;
    const contextUsed = activeContextUsed > 0 ? activeContextUsed : latestCwUsed;
    const contextRemaining = Math.max(0, maxContextTokens - contextUsed);
    const contextPct = maxContextTokens > 0 ? Math.min(100, (contextUsed / maxContextTokens) * 100) : 0;
    const contextRemainingPct =
      maxContextTokens > 0 ? Math.max(0, Math.min(100, (contextRemaining / maxContextTokens) * 100)) : 100;

    let sysTokens = 0;
    let toolsTokens = 0;
    let msgTokens = summaryTokens;
    let sysChildren = [];
    let toolsChildren = [];
    let msgChildren = [];
    let userMsgTokens = 0;
    let botMsgTokens = 0;
    let toolIoTokens = 0;
    let ctxMarkerTokens = summaryTokens;
    let maxBreakdownArrIdx = -1;

    if (latestBreakdown && Array.isArray(latestBreakdown.groups)) {
      let sysGroupCount = 0;
      let toolsGroupCount = 0;
      for (const grp of latestBreakdown.groups) {
        const gName = String(grp.name || '');
        const gTokens = Number(grp.numTokens || 0);
        const children = (grp.children || []).map((c) => ({
          name: String(c.name || ''),
          tokens: Number(c.numTokens || 0),
        }));
        if (grp.type === 1 || grp.type === 5 || grp.type === 6 || grp.type === 9 || /system|skill|subagent|plugin/i.test(gName)) {
          sysTokens += gTokens;
          sysGroupCount++;
          if (children.length > 0) sysChildren.push(...children);
          else if (gTokens > 0 && gName) sysChildren.push({ name: gName, tokens: gTokens });
        } else if (grp.type === 2 || grp.type === 4 || /tool/i.test(gName)) {
          toolsTokens += gTokens;
          toolsGroupCount++;
          if (children.length > 0) toolsChildren.push(...children);
          else if (gTokens > 0 && gName) toolsChildren.push({ name: gName, tokens: gTokens });
        } else if (grp.type === 7 || /message|chat/i.test(gName)) {
          msgTokens += gTokens;
          const mapped = children.map((c) => {
            const m = /^(\d+):\s*(\S+)/.exec(c.name);
            const sIdx = m ? parseInt(m[1], 10) : -1;
            const aIdx = sIdx >= 0 ? resolveArrIdx(sIdx) : -1;
            if (aIdx > maxBreakdownArrIdx) maxBreakdownArrIdx = aIdx;
            const kind = m ? m[2] : c.name;
            const sInfo = sIdx >= 0 ? stepInfoMap.get(sIdx) : null;
            const kindUpper = String(kind || '').toUpperCase();
            if (kindUpper === 'USER_INPUT') userMsgTokens += c.tokens;
            else if (kindUpper === 'PLANNER_RESPONSE') botMsgTokens += c.tokens;
            else if (isChatContextMessageKind(kind)) ctxMarkerTokens += c.tokens;
            else toolIoTokens += c.tokens;
            const label =
              sInfo && sInfo.toolName
                ? kind === 'GENERIC'
                  ? `#${sIdx} ${sInfo.toolName}`
                  : `#${sIdx} ${kind} (${sInfo.toolName})`
                : sIdx >= 0
                ? `#${sIdx} ${kind}`
                : c.name;
            return {
              ...c,
              stepIdx: sIdx,
              kind,
              toolName: sInfo?.toolName || '',
              label,
            };
          });
          msgChildren.push(...mapped);
        }
      }
      if (sysGroupCount === 1 && sysChildren.length === 1 && sysChildren[0].tokens === sysTokens && !latestBreakdown.groups.some((g) => g.children?.length)) {
        sysChildren = [];
      } else {
        sysChildren.sort((a, b) => b.tokens - a.tokens);
      }
      if (toolsGroupCount === 1 && toolsChildren.length === 1 && toolsChildren[0].tokens === toolsTokens && !latestBreakdown.groups.some((g) => g.children?.length)) {
        toolsChildren = [];
      } else {
        toolsChildren.sort((a, b) => b.tokens - a.tokens);
      }
    }

    if (!latestBreakdown && sysTokens === 0 && toolsTokens === 0) {
      const kSys = Number(known.sysTokens || 0);
      const kTools = Number(known.toolsTokens || 0);
      if (contextUsed === 0 || kSys + kTools <= contextUsed) {
        if (kSys > 0) sysTokens = kSys;
        if (kTools > 0) toolsTokens = kTools;
      }
    }
    // In remote/cloud mode (no server tokenBreakdown), derive base system+tools prompt from Call 0 when clean
    if (
      !latestBreakdown &&
      sysTokens === 0 &&
      toolsTokens === 0 &&
      stepOffset === 0 &&
      effectiveFinalCheckpointIdx < 0 &&
      callList.length > 0 &&
      contextUsed > 0
    ) {
      const firstCall = callList[0];
      const firstArr = callArrIndicesMap.get(firstCall);
      const firstArrIdx = firstArr && firstArr.length > 0 ? Math.min(...firstArr) : -1;
      if (firstArrIdx >= 0) {
        let hadToolBefore = false;
        let preUserTok = 0;
        for (let i = 0; i < firstArrIdx; i++) {
          const st = steps[i];
          if (!st) continue;
          if (isUserTurnBoundary(st)) {
            const q = extractUserPromptText(st);
            preUserTok += q ? estimateTextTokens(q).tokens : 40;
          } else if (st.step?.case && st.step.case !== 'systemMessage' && st.step.case !== 'plannerResponse') {
            hadToolBefore = true;
            break;
          }
        }
        const firstPrompt = firstCall.inputTokens + firstCall.cacheReadTokens + firstCall.cacheWriteTokens;
        const estBase = firstPrompt - preUserTok;
        if (!hadToolBefore && estBase > 1000 && estBase <= contextUsed) {
          sysTokens = estBase;
        }
      }
    }
    if (contextUsed > sysTokens + toolsTokens + msgTokens && steps.length - 1 > maxBreakdownArrIdx) {
      const extraTokens = contextUsed - (sysTokens + toolsTokens + msgTokens);
      let postChatWeight = 0;
      let postUserWeight = 0;
      let postToolWeight = 0;
      const postToolSteps = [];
      // Steps at or before the latest real checkpoint are already compacted away.
      // Proto3 default checkpointIndex: 0 is ignored unless step 0 is actually a checkpoint.
      for (let idx = Math.max(maxBreakdownArrIdx, checkpointFloor) + 1; idx < steps.length; idx++) {
        const st = steps[idx];
        if (!st) continue;
        const sc = st.step?.case || '';
        if (isUserTurnBoundary(st)) {
          const q = extractUserPromptText(st);
          const w = Math.max(80, q ? estimateTextTokens(q).tokens : 40);
          postUserWeight += w;
          postChatWeight += w;
          continue;
        }
        if (!sc || (sc !== 'plannerResponse' && isChatContextMessageKind(sc))) continue;
        const val = st.step?.value || {};
        if (sc === 'plannerResponse') {
          const tcText = Array.isArray(val.toolCalls)
            ? val.toolCalls.map((tc) => `${tc.name || ''}${tc.argumentsJson || ''}`).join('')
            : '';
          const txt = `${val.response || ''}${tcText}${val.thinking || ''}`;
          const w = Math.max(80, txt ? estimateTextTokens(txt).tokens : 40);
          postChatWeight += w;
        } else {
          const est = estimateToolStepTokens(val);
          const w = Math.max(400, est);
          const realIdx = stepRealIndices[idx];
          const sInfo = stepInfoMap.get(realIdx);
          const rawTool = sInfo?.toolName ? sInfo.toolName.split(':')[0].trim() : sc || 'tool';
          postToolWeight += w;
          postToolSteps.push({
            stepIdx: realIdx,
            kind: 'GENERIC',
            toolName: sInfo?.toolName || rawTool,
            label: sInfo?.toolName ? `#${realIdx} ${sInfo.toolName}` : `#${realIdx} ${rawTool}`,
            weight: w,
          });
        }
      }
      const totalPostWeight = postChatWeight + postToolWeight;
      if (totalPostWeight > 0) {
        const extraTool = Math.round(extraTokens * (postToolWeight / totalPostWeight));
        const extraChat = extraTokens - extraTool;
        const extraUser = postChatWeight > 0 ? Math.round(extraChat * (postUserWeight / postChatWeight)) : 0;
        const extraBot = extraChat - extraUser;
        msgTokens += extraTokens;
        toolIoTokens += extraTool;
        userMsgTokens += extraUser;
        botMsgTokens += extraBot;
        if (extraTool > 0 && postToolWeight > 0) {
          for (const pts of postToolSteps) {
            const alloc = Math.round(extraTool * (pts.weight / postToolWeight));
            msgChildren.push({
              name: `${pts.stepIdx}: GENERIC`,
              tokens: alloc,
              stepIdx: pts.stepIdx,
              kind: pts.kind,
              toolName: pts.toolName,
              label: pts.label,
            });
          }
        }
      }
    }
    if (contextUsed > 0 && sysTokens === 0 && toolsTokens === 0 && msgTokens === 0) {
      msgTokens = contextUsed;
    }

    const lastCall = callList.length ? callList[callList.length - 1] : null;
    const totalPrompt = sumInput + sumCacheRead + sumCacheWrite;
    const cacheHitPct = totalPrompt > 0 ? (sumCacheRead / totalPrompt) * 100 : 0;
    const overallThinkPct = sumOutput > 0 ? (sumThinking / sumOutput) * 100 : 0;
    const totalTokens = sumInput + sumCacheRead + sumCacheWrite + sumOutput;
    const avgTtft = ttftCount > 0 ? ttftSum / ttftCount : 0;
    const avgSpeed = timedStreamSum > 0.05 && timedOutputSum > 0 ? Math.round(timedOutputSum / timedStreamSum) : 0;
    if (!sustainedPeakSpeed) sustainedPeakSpeed = peakSpeed;

    // Live streaming speed & token estimate when the latest plannerResponse step is currently generating
    let liveSpeed = 0;
    let liveTokens = 0;
    const nowSec = typeof opts.nowSec === 'number' ? opts.nowSec : Date.now() / 1000;
    for (let i = steps.length - 1; i >= 0; i--) {
      const st = steps[i];
      if (!st) continue;
      if (st.status !== 1 && st.status !== 2) continue;
      if (st.step?.case !== 'plannerResponse') break;
      const hasLaterStep = i < steps.length - 1 && steps.slice(i + 1).some((s) => s && s.step?.case);
      if (hasLaterStep) break;
      const pv = st.step?.value || {};
      const tcText = Array.isArray(pv.toolCalls)
        ? pv.toolCalls.map((tc) => `${tc.name || ''}${tc.argumentsJson || ''}`).join('')
        : '';
      const liveText = `${pv.thinking || ''}${pv.response || ''}${tcText}`;
      const textTokens = liveText ? estimateTextTokens(liveText).tokens : 0;
      const modelOutTokens = Number(st.metadata?.modelUsage?.outputTokens || 0);
      liveTokens = Math.max(modelOutTokens, textTokens);
      const viewableSec = tsSec(st.metadata?.viewableAt);
      const finishedSec = tsSec(st.metadata?.finishedGeneratingAt);
      if (viewableSec > 0 && finishedSec === 0) {
        const elapsed = nowSec - viewableSec;
        if (elapsed >= 0.35 && elapsed < 3600 && liveTokens >= 5) {
          liveSpeed = Math.round(liveTokens / elapsed);
        }
      }
      break;
    }

    const displaySpeed = liveSpeed > 0 ? liveSpeed : lastCall?.speed > 0 ? lastCall.speed : latestValidSpeed;
    const isLiveSpeed = liveSpeed > 0;

    const compactedSteps = reportedCheckpoint === effectiveFinalCheckpointIdx && Array.isArray(latestChatStart?.stepsCoveredByCheckpoint)
      ? latestChatStart.stepsCoveredByCheckpoint.length
      : 0;
    const truncationReason = Number(latestCw?.truncationReason || 0);

    // Detect active/running, active step metadata, or error state for mascot & status
    let isRunning = false;
    let isThinking = false;
    let hasError = false;
    let activeStep = null;
    for (let i = 0; i < steps.length; i++) {
      const st = steps[i];
      if (!st) continue;
      if (st.status === 1 || st.status === 2) {
        isRunning = true;
        const stepCase = typeof st.step?.case === 'string' ? st.step.case : '';
        const toolName = typeof st.metadata?.toolCall?.name === 'string' ? st.metadata.toolCall.name.trim() : '';
        const sri = st.step?.value?.result?.stepRenderInfo;
        const icon = typeof sri?.icon === 'string' ? sri.icon : '';
        const aggregationKey = typeof sri?.aggregationKey === 'string' ? sri.aggregationKey : '';
        const hasResponse =
          stepCase === 'plannerResponse' &&
          typeof st.step?.value?.response === 'string' &&
          st.step.value.response.trim().length > 0;
        const stepIsThinking = stepCase === 'thinking' || (stepCase === 'plannerResponse' && !hasResponse);
        if (stepCase === 'plannerResponse' && !st.step?.value?.response) isThinking = true;
        const isHiddenMetaTool =
          stepCase === 'generic' &&
          (sri?.hidden === true ||
            toolName === 'update_focus' ||
            toolName === 'update_steps' ||
            toolName === 'set_focus' ||
            toolName === 'todo_list');
        if (!isHiddenMetaTool || !activeStep) {
          activeStep = {
            stepCase,
            toolName,
            icon,
            aggregationKey,
            isThinking: stepIsThinking,
            hasResponse,
          };
        }
      }
      if (i >= Math.max(0, steps.length - 8) && (st.status === 4 || st.status === 6)) {
        hasError = true;
      }
    }
    if (!isRunning && (t.agentStatus === 2 || t.fullyIdle === false)) {
      isRunning = true;
    }

    // Build per-turn details (turnDetails) using a single-pass hasUnconsumedTurn state machine
    const userBoundaries = [];
    for (let idx = 0; idx < steps.length; idx++) {
      if (isUserTurnBoundary(steps[idx])) {
        userBoundaries.push({
          idx,
          realIdx: stepRealIndices[idx],
          prompt: extractUserPromptText(steps[idx]),
          startTimeSec: tsSec(steps[idx]?.metadata?.createdAt),
        });
      }
    }

    const toRealStepIdx = (arrIdx) => {
      if (arrIdx < 0) return arrIdx;
      if (arrIdx < stepRealIndices.length) return stepRealIndices[arrIdx];
      return stepOffset + arrIdx;
    };

    const turnDetails = [];
    if (callList.length > 0) {
      const callsByStep = new Map();
      const unindexedCalls = [];
      let lastMappedStep = -1;
      for (const c of callList) {
        const validArr = callArrIndicesMap.get(c) || [];
        if (validArr.length > 0) {
          const anchor = Math.min(...validArr);
          lastMappedStep = anchor;
          if (!callsByStep.has(anchor)) callsByStep.set(anchor, []);
          callsByStep.get(anchor).push(c);
        } else if (lastMappedStep >= 0 && userBoundaries.length > 0) {
          let targetStep = lastMappedStep;
          if (c.createdAtSec > 0) {
            for (let b = userBoundaries.length - 1; b >= 0; b--) {
              if (userBoundaries[b].startTimeSec > 0 && c.createdAtSec >= userBoundaries[b].startTimeSec - 1) {
                if (userBoundaries[b].idx >= lastMappedStep) targetStep = userBoundaries[b].idx;
                break;
              }
            }
          }
          if (!callsByStep.has(targetStep)) callsByStep.set(targetStep, []);
          callsByStep.get(targetStep).push(c);
        } else {
          unindexedCalls.push(c);
        }
      }

      const buckets = [];
      let hasUnconsumedTurn = false;
      let pendingPrompts = [];
      let pendingUserStepIdx = -1;
      let pendingStartTimeSec = 0;
      let activeBucket = null;

      const pushPendingPrompt = (text) => {
        if (!text) return;
        if (pendingPrompts.length === 0 || pendingPrompts[pendingPrompts.length - 1] !== text) {
          pendingPrompts.push(text);
        }
      };

      const closeActiveBucketAt = (nextIdx, nextTimeSec) => {
        if (!activeBucket) return;
        if (
          activeBucket.nextUserStepIdx === Infinity &&
          typeof nextIdx === 'number' &&
          nextIdx > activeBucket.userStepIdx
        ) {
          activeBucket.nextUserStepIdx = nextIdx;
        }
        if (
          !Number.isFinite(activeBucket.nextStartTimeSec) &&
          typeof nextTimeSec === 'number' &&
          nextTimeSec > 0 &&
          nextTimeSec >= activeBucket.startTimeSec
        ) {
          activeBucket.nextStartTimeSec = nextTimeSec;
        }
      };

      const startNewBucket = (fallbackStepIdx, fallbackTimeSec) => {
        const uIdx = pendingUserStepIdx >= 0 ? pendingUserStepIdx : fallbackStepIdx;
        const startTimeSec = pendingStartTimeSec || fallbackTimeSec || 0;
        closeActiveBucketAt(uIdx, startTimeSec);
        const bucket = {
          userStepIdx: uIdx,
          nextUserStepIdx: Infinity,
          lastStepIdx: toRealStepIdx(uIdx),
          startTimeSec,
          nextStartTimeSec: Infinity,
          prompts: pendingPrompts.slice(),
          calls: [],
        };
        buckets.push(bucket);
        activeBucket = bucket;
        hasUnconsumedTurn = false;
        pendingPrompts = [];
        pendingUserStepIdx = -1;
        pendingStartTimeSec = 0;
        return bucket;
      };

      if (userBoundaries.length > 0 && callsByStep.size > 0) {
        const maxStepIdx = Math.max(steps.length - 1, ...Array.from(callsByStep.keys()));
        for (let idx = 0; idx <= maxStepIdx; idx++) {
          const st = steps[idx];
          if (st && isUserTurnBoundary(st)) {
            const boundaryTimeSec = tsSec(st.metadata?.createdAt);
            closeActiveBucketAt(idx, boundaryTimeSec);
            if (!hasUnconsumedTurn) {
              hasUnconsumedTurn = true;
              pendingUserStepIdx = idx;
              pendingStartTimeSec = boundaryTimeSec;
              pendingPrompts = [];
            }
            pushPendingPrompt(extractUserPromptText(st));
          }
          const stepCalls = callsByStep.get(idx);
          if (stepCalls && stepCalls.length > 0) {
            if (hasUnconsumedTurn || !activeBucket) {
              startNewBucket(idx, tsSec(st?.metadata?.createdAt) || stepCalls[0]?.createdAtSec || 0);
            }
            for (const c of stepCalls) {
              activeBucket.calls.push(c);
              if (Array.isArray(c.stepIndices) && c.stepIndices.length > 0) {
                activeBucket.lastStepIdx = Math.max(activeBucket.lastStepIdx, ...c.stepIndices);
              } else {
                activeBucket.lastStepIdx = Math.max(activeBucket.lastStepIdx, toRealStepIdx(idx));
              }
            }
          }
        }
        if (unindexedCalls.length > 0 && buckets.length > 0) {
          buckets[0].calls = [...unindexedCalls, ...buckets[0].calls];
        }
      } else if (userBoundaries.length > 0) {
        const hasAnyCallTs = callList.some((c) => c.createdAtSec > 0);
        const hasAnyUserTs = userBoundaries.some((u) => u.startTimeSec > 0);
        if (hasAnyCallTs && hasAnyUserTs) {
          let uCursor = 0;
          const consumeBoundary = (ub) => {
            closeActiveBucketAt(ub.idx, ub.startTimeSec);
            if (!hasUnconsumedTurn) {
              hasUnconsumedTurn = true;
              pendingUserStepIdx = ub.idx;
              pendingStartTimeSec = ub.startTimeSec;
              pendingPrompts = [];
            }
            pushPendingPrompt(ub.prompt);
          };
          for (const c of callList) {
            if (c.createdAtSec > 0) {
              while (uCursor < userBoundaries.length) {
                const ub = userBoundaries[uCursor];
                if (ub.startTimeSec > 0 && ub.startTimeSec > c.createdAtSec + 1) break;
                if (ub.startTimeSec === 0 && (activeBucket || hasUnconsumedTurn)) break;
                consumeBoundary(ub);
                uCursor++;
              }
            } else if (!activeBucket && !hasUnconsumedTurn && uCursor < userBoundaries.length) {
              consumeBoundary(userBoundaries[uCursor]);
              uCursor++;
            }
            if (hasUnconsumedTurn || !activeBucket) {
              startNewBucket(pendingUserStepIdx >= 0 ? pendingUserStepIdx : 0, c.createdAtSec || 0);
            }
            activeBucket.calls.push(c);
          }
          if (uCursor < userBoundaries.length) {
            closeActiveBucketAt(userBoundaries[uCursor].idx, userBoundaries[uCursor].startTimeSec);
          }
        } else {
          const firstUb = userBoundaries[0];
          pendingUserStepIdx = firstUb.idx;
          pendingStartTimeSec = firstUb.startTimeSec;
          for (const ub of userBoundaries) pushPendingPrompt(ub.prompt);
          const b = startNewBucket(firstUb.idx, firstUb.startTimeSec);
          b.calls.push(...callList);
        }
      } else {
        let prevCtx = sysTokens + toolsTokens;
        for (let i = 0; i < callList.length; i++) {
          const c = callList[i];
          const ctxU = c.contextUsed || prevCtx;
          const ctxDelta = ctxU - prevCtx;
          prevCtx = ctxU;
          const firstIdx = c.stepIndices?.[0] ?? -1;
          const firstArrIdx = firstIdx >= 0 ? resolveArrIdx(firstIdx) : -1;
          const startTimeSec = firstArrIdx >= 0 ? tsSec(steps[firstArrIdx]?.metadata?.createdAt) : c.createdAtSec || 0;
          const stepObj = firstArrIdx >= 0 ? steps[firstArrIdx] : null;
          const turnInProgress = Boolean(stepObj && (stepObj.status === 1 || stepObj.status === 2));
          turnDetails.push({
            turn: i + 1,
            userStepIdx: firstIdx,
            nextUserStepIdx: Infinity,
            lastStepIdx: firstIdx,
            startTimeSec,
            nextStartTimeSec: Infinity,
            inProgress: turnInProgress,
            model: c.modelDisplayName || '',
            calls: 1,
            toolCalls: 0,
            ctxUsed: ctxU,
            ctxUsedKnown: Number(c.contextUsed || 0) > 0,
            ctxMax: Number(c.ownWindowMax || 0),
            ctxDelta,
            output: c.outputTokens || 0,
            thinking: c.thinkingTokens || 0,
            speed: c.speed || 0,
            ttft: c.ttft || 0,
            cacheHitPct: Math.round(c.cacheHitPct || 0),
            userPreview: '',
            subagentCount: 0,
            subagentCalls: 0,
            subagentTokens: 0,
          });
        }
      }

      if (buckets.length > 0) {
        const isUnfinishedPlannerResponse = (st) => {
          const pv = st?.step?.value;
          if (!pv || typeof pv !== 'object') return true;
          if (Array.isArray(pv.toolCalls) && pv.toolCalls.length > 0) return true;
          const respText =
            typeof pv.modifiedResponse === 'string' && pv.modifiedResponse.trim().length > 0
              ? pv.modifiedResponse
              : typeof pv.response === 'string'
              ? pv.response
              : '';
          return respText.trim().length === 0;
        };
        let prevCtx = sysTokens + toolsTokens;
        for (const b of buckets) {
          if (b.calls.length === 0) continue;
          const lastC = b.calls[b.calls.length - 1];
          const ctxU = lastC.contextUsed || prevCtx;
          const ctxDelta = ctxU - prevCtx;
          prevCtx = ctxU;
          const outSum = b.calls.reduce((s, x) => s + (x.outputTokens || 0), 0);
          const thinkSum = b.calls.reduce((s, x) => s + (x.thinkingTokens || 0), 0);
          const mergedPrompt = b.prompts.join(' / ').trim();
          let turnToolCalls = 0;
          let turnInProgress = false;
          let lastNonSysCase = '';
          let lastNonSysStep = null;
          const endIdx = Math.min(steps.length, b.nextUserStepIdx);
          for (let sIdx = Math.max(0, b.userStepIdx); sIdx < endIdx; sIdx++) {
            const st = steps[sIdx];
            if (!st) continue;
            if (st.status === 1 || st.status === 2) turnInProgress = true;
            if (sIdx === b.userStepIdx || isUserTurnBoundary(st)) continue;
            const sc = st?.step?.case;
            if (sc && sc !== 'systemMessage' && sc !== 'checkpoint') {
              lastNonSysCase = sc;
              lastNonSysStep = st;
              if (sc !== 'plannerResponse') {
                turnToolCalls++;
              }
            }
          }
          if (
            !turnInProgress &&
            !Number.isFinite(b.nextUserStepIdx) &&
            !hasUnconsumedTurn &&
            isRunning &&
            lastNonSysCase &&
            (lastNonSysCase !== 'plannerResponse' || isUnfinishedPlannerResponse(lastNonSysStep))
          ) {
            turnInProgress = true;
          }
          const turnModelKey = normModelKey(lastC.modelDisplayName);
          const turnModelId = Number(lastC.modelId || 0);
          let turnCtxMax = Number(lastC.ownWindowMax || 0);
          if (!(turnCtxMax > 0) && turnModelKey && turnModelKey !== 'unknown') {
            for (let k = b.calls.length - 2; k >= 0; k--) {
              const cand = b.calls[k];
              const candMax = Number(cand?.ownWindowMax || 0);
              const candModelId = Number(cand?.modelId || 0);
              if (turnModelId > 0 && candModelId > 0 && turnModelId !== candModelId) continue;
              if (candMax > 0 && normModelKey(cand?.modelDisplayName) === turnModelKey) {
                turnCtxMax = candMax;
                break;
              }
            }
          }
          turnDetails.push({
            turn: turnDetails.length + 1,
            userStepIdx: toRealStepIdx(b.userStepIdx),
            nextUserStepIdx: Number.isFinite(b.nextUserStepIdx) ? toRealStepIdx(b.nextUserStepIdx) : Infinity,
            lastStepIdx: b.lastStepIdx,
            startTimeSec: b.startTimeSec,
            nextStartTimeSec: b.nextStartTimeSec,
            inProgress: turnInProgress,
            model: lastC.modelDisplayName || '',
            calls: b.calls.length,
            toolCalls: turnToolCalls,
            ctxUsed: ctxU,
            ctxUsedKnown: Number(lastC.contextUsed || 0) > 0,
            ctxMax: turnCtxMax,
            ctxDelta,
            output: outSum,
            thinking: thinkSum,
            speed: lastC.speed || 0,
            ttft: lastC.ttft || 0,
            cacheHitPct: Math.round(lastC.cacheHitPct || 0),
            userPreview: mergedPrompt ? mergedPrompt.slice(0, 80) : '',
            subagentCount: 0,
            subagentCalls: 0,
            subagentTokens: 0,
          });
        }
      }
    }

    const toolChildren = msgChildren.filter((mc) => !isChatContextMessageKind(mc.kind));
    const toolMap = new Map();
    for (const mc of toolChildren) {
      const rawTool = mc.toolName ? mc.toolName.split(':')[0].trim() : mc.kind || 'tool';
      const entry = toolMap.get(rawTool) || { name: rawTool, count: 0, tokens: 0 };
      entry.count += 1;
      entry.tokens += Number(mc.tokens || 0);
      toolMap.set(rawTool, entry);
    }
    if (toolMap.size === 0 && stepInfoMap.size > 0) {
      for (const [sKey, sInfo] of stepInfoMap.entries()) {
        if (!sInfo.toolName || isChatContextMessageKind(sInfo.stepCase)) continue;
        if (effectiveFinalCheckpointIdx >= 0 && !(Number(sKey) > effectiveFinalCheckpointIdx)) continue;
        const rawTool = sInfo.toolName.split(':')[0].trim();
        const entry = toolMap.get(rawTool) || { name: rawTool, count: 0, tokens: 0 };
        entry.count += 1;
        toolMap.set(rawTool, entry);
      }
    }
    const toolBreakdown = Array.from(toolMap.values()).sort((a, b) => b.tokens - a.tokens || b.count - a.count);

    const clampedToolResults = msgTokens > 0 ? Math.min(msgTokens, toolIoTokens) : toolIoTokens;
    const chatMsgTokens = msgTokens > 0 ? Math.max(0, msgTokens - clampedToolResults) : userMsgTokens + botMsgTokens;

    const result = {
      cascadeId,
      turns: turnDetails.length || callList.length,
      turnDetails,
      toolBreakdown,
      chatMsgTokens,
      toolResultsTokens: clampedToolResults,
      overheadTokens: Math.max(0, contextUsed - (sysTokens + toolsTokens + msgTokens)),
      lastModel: lastCall?.modelDisplayName || '',
      lastFreshInput: lastCall?.inputTokens || 0,
      lastCacheRead: lastCall?.cacheReadTokens || 0,
      lastOutput: lastCall?.outputTokens || 0,
      lastThinking: lastCall?.thinkingTokens || 0,
      totalOutput: sumOutput,
      subagents: [],
      subagentCount: 0,
      subagentCalls: 0,
      subagentTokens: 0,
      calls: callList.length,
      totalCalls: callList.length,
      callList,
      lastCall,
      hasCalls: callList.length > 0,
      steps: totalStepsLength,
      totalSteps: totalStepsLength,
      contextUsed,
      contextRemaining,
      maxContextTokens,
      contextPct,
      contextRemainingPct,
      sysTokens,
      toolsTokens,
      msgTokens,
      sysChildren,
      toolsChildren,
      msgChildren,
      topSteps: toolChildren.sort((a, b) => b.tokens - a.tokens).slice(0, 10),
      userMsgTokens,
      botMsgTokens,
      toolIoTokens,
      ctxMarkerTokens,
      sumInput,
      sumCacheRead,
      sumCacheWrite,
      sumOutput,
      sumThinking,
      sumResponse,
      totalTokens,
      sumAllTokens: totalTokens,
      cacheHitPct,
      overallCacheHitPct: cacheHitPct,
      overallThinkPct,
      lastSpeed,
      lastTtft,
      avgTtft,
      avgSpeed,
      latestValidSpeed,
      liveSpeed,
      liveTokens,
      displaySpeed,
      isLiveSpeed,
      peakSpeed,
      sustainedPeakSpeed,
      checkpointIdx: effectiveFinalCheckpointIdx,
      compactedSteps,
      truncationReason,
      budgets: latestBudgets || {
        customizationTokenBudget: known.customizationTokenBudget || 20000,
        rulesTokenBudget: known.rulesTokenBudget || 20000,
      },
      hasActiveLimits: Boolean(latestCwMaxTokens > 0 || latestModelInfoMaxTokens > 0),
      hasExactContextLimits: Boolean(latestCwMaxTokens > 0),
      isRunning,
      isThinking,
      hasError,
      activeStep,
    };

    if (Array.isArray(opts.subagents) && opts.subagents.length > 0) {
      attachSubagentSummaries(result, opts.subagents);
    }

    return result;
  }

  function attachSubagentSummaries(convoData, subagentItems) {
    if (!convoData || !Array.isArray(subagentItems)) return convoData;
    const normalized = [];
    for (const raw of subagentItems) {
      if (!raw) continue;
      const id = String(raw.id || raw.cascadeId || '');
      const analysis = raw.analysis || (raw.trajectory ? analyzeActiveConversation(raw.trajectory, { cascadeId: id }) : null);
      const rawTrajSteps = unwrapTrajectoryInput(raw.trajectory)?.steps || [];
      let earliestStepSec = 0;
      for (const st of rawTrajSteps) {
        const sSec = tsSec(st?.metadata?.createdAt);
        if (sSec > 0) {
          earliestStepSec = sSec;
          break;
        }
      }
      const createdAtSec =
        Number(raw.createdAtSec || 0) ||
        (Number(raw.createdAtMs || 0) > 0 ? Number(raw.createdAtMs) / 1000 : 0) ||
        tsSec(raw.createdAt || raw.createdTime) ||
        earliestStepSec ||
        0;
      const status = Number(raw.status ?? (analysis?.isRunning ? 2 : 1));
      const calls = Number(raw.calls ?? analysis?.totalCalls ?? 0);
      const totalTokens = Number(raw.totalTokens ?? analysis?.totalTokens ?? 0);
      const outputTokens = Number(raw.outputTokens ?? analysis?.totalOutput ?? 0);
      const contextUsed = Number(raw.contextUsed ?? analysis?.contextUsed ?? 0);
      const steps = Number(raw.steps ?? analysis?.totalSteps ?? raw.stepCount ?? 0);
      const model = String(raw.model || analysis?.lastModel || '');
      const speed = Number(raw.speed ?? analysis?.displaySpeed ?? analysis?.avgSpeed ?? 0);
      const toolCount = Number(
        raw.toolCount ?? (analysis?.toolBreakdown || []).reduce((acc, t) => acc + (t.count || 0), 0)
      );
      normalized.push({
        id,
        shortId: id ? id.slice(0, 8) : 'subagent',
        parentId: String(raw.parentId || ''),
        rootId: String(raw.rootId || ''),
        summary: String(raw.summary || ''),
        status,
        isRunning: status === 2 || Boolean(analysis?.isRunning),
        steps,
        calls,
        model,
        totalTokens,
        outputTokens,
        contextUsed,
        speed,
        toolCount,
        createdAtSec,
      });
    }
    normalized.sort((a, b) => (a.createdAtSec || 0) - (b.createdAtSec || 0));

    convoData.subagents = normalized;
    convoData.subagentCount = normalized.length;
    convoData.subagentCalls = normalized.reduce((s, x) => s + (x.calls || 0), 0);
    convoData.subagentTokens = normalized.reduce((s, x) => s + (x.totalTokens || 0), 0);

    if (Array.isArray(convoData.turnDetails) && convoData.turnDetails.length > 0) {
      for (const td of convoData.turnDetails) {
        td.subagentCount = 0;
        td.subagentCalls = 0;
        td.subagentTokens = 0;
      }
      for (const sub of normalized) {
        let targetTurn = convoData.turnDetails[convoData.turnDetails.length - 1];
        if (sub.createdAtSec > 0) {
          for (let i = convoData.turnDetails.length - 1; i >= 0; i--) {
            const td = convoData.turnDetails[i];
            if (td.startTimeSec > 0 && sub.createdAtSec >= td.startTimeSec - 2) {
              targetTurn = td;
              break;
            }
          }
        }
        if (targetTurn) {
          sub.rootTurnIndex = targetTurn.turn;
          targetTurn.subagentCount = (targetTurn.subagentCount || 0) + 1;
          targetTurn.subagentCalls = (targetTurn.subagentCalls || 0) + (sub.calls || 1);
          targetTurn.subagentTokens = (targetTurn.subagentTokens || 0) + (sub.totalTokens || 0);
        }
      }
    }
    return convoData;
  }

  const QUOTA_MANUAL_REFRESH_COOLDOWN_MS = 180000;
  const QUOTA_SNAPSHOT_TTL_MS = 30 * 60 * 1000;
  const QUOTA_SNAPSHOT_STORAGE_KEY = 'ag-cs-quota-snapshots-v1';
  const QUOTA_SNAPSHOT_MAX_ACCOUNTS = 8;
  const QUOTA_SNAPSHOT_MAX_RAW_ACCOUNTS = 64;
  const QUOTA_SNAPSHOT_MAX_GROUPS = 20;
  const QUOTA_SNAPSHOT_MAX_BUCKETS = 8;
  const QUOTA_SNAPSHOT_MAX_FUTURE_SKEW_MS = 60000;
  const QUOTA_RESET_CYCLE_SHIFT_MS = 60000;
  const QUOTA_ACCOUNT_KEY_RE = /^acct:[0-9a-f]{24}$/;
  const QUOTA_POOL_KEY_RE = /^pool:(gemini|gemini_argon|gemini_flash|claude_gpt|claude|gpt|other):[0-9a-f]{16}$/;
  const QUOTA_WINDOW_ENUM = new Set(['5h', 'weekly', 'daily', 'other']);
  const QUOTA_POOL_KIND_LABELS = Object.freeze({
    gemini: 'Gemini',
    gemini_argon: 'Gemini 4 Argon',
    gemini_flash: 'Gemini Flash',
    claude_gpt: 'Claude / GPT',
    claude: 'Claude',
    gpt: 'GPT',
    other: 'Pool',
  });

  const SHA256_K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ];

  function utf8ToBytes(str) {
    const s = String(str ?? '');
    const bytes = [];
    for (let i = 0; i < s.length; i += 1) {
      let cp = s.charCodeAt(i);
      if (cp >= 0xd800 && cp <= 0xdbff && i + 1 < s.length) {
        const low = s.charCodeAt(i + 1);
        if (low >= 0xdc00 && low <= 0xdfff) {
          cp = 0x10000 + ((cp - 0xd800) << 10) + (low - 0xdc00);
          i += 1;
        }
      }
      if (cp < 0x80) {
        bytes.push(cp);
      } else if (cp < 0x800) {
        bytes.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
      } else if (cp < 0x10000) {
        bytes.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
      } else {
        bytes.push(
          0xf0 | (cp >> 18),
          0x80 | ((cp >> 12) & 0x3f),
          0x80 | ((cp >> 6) & 0x3f),
          0x80 | (cp & 0x3f),
        );
      }
    }
    return bytes;
  }

  function sha256Hex(input) {
    const msg = utf8ToBytes(input);
    const bitLen = msg.length * 8;
    msg.push(0x80);
    while ((msg.length % 64) !== 56) msg.push(0);
    const hi = Math.floor(bitLen / 0x100000000);
    const lo = bitLen >>> 0;
    msg.push(
      (hi >>> 24) & 0xff, (hi >>> 16) & 0xff, (hi >>> 8) & 0xff, hi & 0xff,
      (lo >>> 24) & 0xff, (lo >>> 16) & 0xff, (lo >>> 8) & 0xff, lo & 0xff,
    );
    let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
    let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
    const w = new Array(64);
    const rotr = (x, n) => (x >>> n) | (x << (32 - n));
    for (let off = 0; off < msg.length; off += 64) {
      for (let i = 0; i < 16; i += 1) {
        const j = off + i * 4;
        w[i] = ((msg[j] << 24) | (msg[j + 1] << 16) | (msg[j + 2] << 8) | msg[j + 3]) >>> 0;
      }
      for (let i = 16; i < 64; i += 1) {
        const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
        const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
      }
      let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
      for (let i = 0; i < 64; i += 1) {
        const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        const ch = (e & f) ^ (~e & g);
        const t1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
        const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const t2 = (S0 + maj) >>> 0;
        h = g; g = f; f = e; e = (d + t1) >>> 0;
        d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
      h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
    }
    return [h0, h1, h2, h3, h4, h5, h6, h7]
      .map((n) => n.toString(16).padStart(8, '0'))
      .join('');
  }

  function hashQuotaPrincipal(rawPrincipal) {
    const clean = typeof rawPrincipal === 'string'
      ? rawPrincipal.trim()
      : typeof rawPrincipal === 'number' && Number.isFinite(rawPrincipal)
      ? String(rawPrincipal)
      : '';
    if (!clean) return '';
    return 'acct:' + sha256Hex('ag-cs-quota-acct-v1:' + clean).slice(0, 24);
  }

  function resolveQuotaAccountKey(userStatusOrState) {
    const us = unwrapUserStatus(userStatusOrState);
    if (!us) return '';
    for (const field of ['userId', 'accountId', 'uid']) {
      const val = us[field];
      if (typeof val === 'string' && val.trim()) {
        return hashQuotaPrincipal('id:' + val.trim());
      }
      if (typeof val === 'number' && Number.isFinite(val)) {
        return hashQuotaPrincipal('id:' + String(val));
      }
    }
    for (const field of ['email', 'userEmail']) {
      const val = us[field];
      if (typeof val === 'string' && val.trim()) {
        return hashQuotaPrincipal('email:' + val.trim().toLowerCase());
      }
    }
    return '';
  }

  function normalizeQuotaPoolKey(name) {
    if (typeof name !== 'string') return '';
    return name.trim().toLowerCase().replace(/\s+/g, ' ');
  }

  function classifyCanonicalQuotaPoolKind(name) {
    const raw = typeof name === 'string' ? name.trim() : '';
    if (!raw) return 'other';
    const hasArgon = /\bargon\b/i.test(raw);
    const hasFlash = /\bflash\b/i.test(raw);
    const hasGemini = /\b(?:gemini|orchestrator)\b/i.test(raw);
    const hasClaude = /\b(?:claude|sonnet|opus|haiku)\b/i.test(raw);
    const hasGpt = /\b(?:gpt|openai)\b/i.test(raw);
    if (hasClaude && hasGpt) return 'claude_gpt';
    if (hasClaude) return 'claude';
    if (hasGpt) return 'gpt';
    if (hasArgon) return 'gemini_argon';
    if (hasFlash && hasGemini) return 'gemini_flash';
    if (hasGemini) return 'gemini';
    return 'other';
  }

  function resolveQuotaPoolKey(nameOrGroup) {
    if (nameOrGroup && typeof nameOrGroup === 'object' && !Array.isArray(nameOrGroup)) {
      if (typeof nameOrGroup.poolKey === 'string' && QUOTA_POOL_KEY_RE.test(nameOrGroup.poolKey)) {
        return nameOrGroup.poolKey;
      }
      const nm = typeof nameOrGroup.displayName === 'string'
        ? nameOrGroup.displayName
        : typeof nameOrGroup.name === 'string'
        ? nameOrGroup.name
        : '';
      return resolveQuotaPoolKey(nm);
    }
    const norm = normalizeQuotaPoolKey(nameOrGroup);
    const kind = classifyCanonicalQuotaPoolKind(norm);
    if (!norm) return `pool:${kind}:0000000000000000`;
    const digest = sha256Hex('ag-cs-quota-pool-v1:' + norm).slice(0, 16);
    return `pool:${kind}:${digest}`;
  }

  function resolveSafePoolDisplayName(poolKey, usedCounts) {
    const m = typeof poolKey === 'string' ? QUOTA_POOL_KEY_RE.exec(poolKey) : null;
    const kind = m ? m[1] : 'other';
    const base = QUOTA_POOL_KIND_LABELS[kind] || 'Pool';
    if (!usedCounts) return kind === 'other' ? 'Pool #1' : base;
    const count = (usedCounts.get(kind) || 0) + 1;
    usedCounts.set(kind, count);
    if (kind === 'other') return `Pool #${count}`;
    return count === 1 ? base : `${base} #${count}`;
  }

  function normalizeQuotaWindow(rawWindow) {
    if (typeof rawWindow !== 'string') return 'other';
    const w = rawWindow.trim().toLowerCase();
    if (QUOTA_WINDOW_ENUM.has(w)) return w;
    return 'other';
  }

  // Unified timestamp validation used identically across host modelQuotaApi.queries,
  // in-memory Studio snapshots, and persisted localStorage snapshots.
  function isValidQuotaTimestamp(fetchedAt, nowMs = Date.now(), ttlMs = QUOTA_SNAPSHOT_TTL_MS) {
    if (typeof fetchedAt !== 'number' || !Number.isFinite(fetchedAt) || fetchedAt <= 0) return false;
    if (typeof nowMs !== 'number' || !Number.isFinite(nowMs)) return false;
    if (typeof ttlMs !== 'number' || !Number.isFinite(ttlMs) || ttlMs <= 0) return false;
    if (fetchedAt > nowMs + QUOTA_SNAPSHOT_MAX_FUTURE_SKEW_MS) return false;
    if (nowMs - fetchedAt >= ttlMs) return false;
    return true;
  }

  function readBucketRemainingFractionSafe(b) {
    if (!b || typeof b !== 'object' || Array.isArray(b)) return null;
    if (
      b.remaining &&
      typeof b.remaining === 'object' &&
      !Array.isArray(b.remaining) &&
      b.remaining.case === 'remainingFraction' &&
      typeof b.remaining.value === 'number' &&
      Number.isFinite(b.remaining.value)
    ) {
      return Math.max(0, Math.min(1, b.remaining.value));
    }
    if (typeof b.remainingFraction === 'number' && Number.isFinite(b.remainingFraction)) {
      return Math.max(0, Math.min(1, b.remainingFraction));
    }
    if (typeof b.remainingPct === 'number' && Number.isFinite(b.remainingPct)) {
      return Math.max(0, Math.min(1, b.remainingPct / 100));
    }
    return null;
  }

  function fractionToPct(frac) {
    if (typeof frac !== 'number' || !Number.isFinite(frac)) return null;
    const clamped = Math.max(0, Math.min(1, frac));
    return Math.round(clamped * 100 * 1e6) / 1e6;
  }

  function readBucketRemainingPct(b) {
    const frac = readBucketRemainingFractionSafe(b);
    return frac === null ? null : fractionToPct(frac);
  }

  function readBucketResetMsSafe(b) {
    if (!b || typeof b !== 'object' || Array.isArray(b)) return 0;
    const raw = b.resetTime !== undefined ? b.resetTime : b.resetSeconds;
    if (raw === null || raw === undefined || raw === '') return 0;
    if (typeof raw === 'number') {
      if (!Number.isFinite(raw) || raw <= 0) return 0;
      return raw > 1e11 ? Math.floor(raw) : Math.floor(raw) * 1000;
    }
    if (typeof raw === 'bigint') {
      const n = Number(raw);
      if (!Number.isFinite(n) || n <= 0) return 0;
      return n > 1e11 ? Math.floor(n) : Math.floor(n) * 1000;
    }
    if (typeof raw === 'string') {
      const s = raw.trim();
      if (!s) return 0;
      const asNum = Number(s);
      if (Number.isFinite(asNum) && asNum > 0) {
        return asNum > 1e11 ? Math.floor(asNum) : Math.floor(asNum) * 1000;
      }
      const parsed = Date.parse(s);
      return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
    }
    if (raw instanceof Date) {
      const t = raw.getTime();
      return Number.isFinite(t) && t > 0 ? Math.floor(t) : 0;
    }
    if (typeof raw === 'object' && !Array.isArray(raw)) {
      const sec = raw.seconds;
      const nanos = raw.nanos;
      let totalSec = 0;
      if (typeof sec === 'number' && Number.isFinite(sec)) totalSec += sec;
      else if (typeof sec === 'bigint') totalSec += Number(sec);
      else if (typeof sec === 'string' && sec.trim() !== '') {
        const n = Number(sec.trim());
        if (Number.isFinite(n)) totalSec += n;
        else return 0;
      } else if (sec !== undefined && sec !== null) {
        return 0;
      }
      if (typeof nanos === 'number' && Number.isFinite(nanos)) totalSec += nanos / 1e9;
      else if (typeof nanos === 'string' && nanos.trim() !== '') {
        const n = Number(nanos.trim());
        if (Number.isFinite(n)) totalSec += n / 1e9;
        else return 0;
      } else if (nanos !== undefined && nanos !== null) {
        return 0;
      }
      return Number.isFinite(totalSec) && totalSec > 0 ? Math.floor(totalSec) * 1000 : 0;
    }
    return 0;
  }

  function readBucketResetSeconds(b) {
    const ms = readBucketResetMsSafe(b);
    return ms > 0 ? Math.floor(ms / 1000) : 0;
  }

  function isQuotaBucketExpired(b, fetchedAt, nowMs = Date.now(), ttlMs = QUOTA_SNAPSHOT_TTL_MS) {
    const now = typeof nowMs === 'number' && Number.isFinite(nowMs) ? nowMs : Date.now();
    const bFetched = b && typeof b === 'object' && typeof b.fetchedAt === 'number' && Number.isFinite(b.fetchedAt) && b.fetchedAt > 0
      ? b.fetchedAt
      : fetchedAt;
    if (!isValidQuotaTimestamp(bFetched, now, ttlMs)) return true;
    if (!b || typeof b !== 'object' || Array.isArray(b) || b.disabled) return false;
    const resetMs = readBucketResetMsSafe(b);
    if (resetMs > 0 && now >= resetMs) return true;
    return false;
  }

  function computeActiveWindowSig(groups) {
    if (!Array.isArray(groups) || groups.length === 0) return '';
    const parts = [];
    for (const g of groups) {
      if (!g || typeof g !== 'object' || Array.isArray(g)) continue;
      const pk = resolveQuotaPoolKey(g);
      const bParts = [];
      for (const b of (Array.isArray(g.buckets) ? g.buckets : [])) {
        if (!b || typeof b !== 'object' || Array.isArray(b)) continue;
        const w = normalizeQuotaWindow(b.window);
        const pct = readBucketRemainingPct(b);
        const resetMs = readBucketResetMsSafe(b);
        const dis = b.disabled ? 1 : 0;
        const pctKey = typeof pct === 'number' ? Math.round(pct * 100) : 'n';
        bParts.push(`${w}:${pctKey}:${resetMs}:${dis}`);
      }
      parts.push(`${pk}[${bParts.join(',')}]`);
    }
    return parts.join('|');
  }

  function sanitizeQuotaBucket(b, fetchedAt = 0) {
    if (!b || typeof b !== 'object' || Array.isArray(b)) return null;
    const remainingFraction = readBucketRemainingFractionSafe(b);
    const remainingPct = remainingFraction === null ? null : fractionToPct(remainingFraction);
    const resetMs = readBucketResetMsSafe(b);
    const resetSeconds = resetMs > 0 ? Math.floor(resetMs / 1000) : 0;
    const bucketFetchedAt = typeof b.fetchedAt === 'number' && Number.isFinite(b.fetchedAt) && b.fetchedAt > 0
      ? b.fetchedAt
      : (typeof fetchedAt === 'number' && Number.isFinite(fetchedAt) && fetchedAt > 0 ? fetchedAt : 0);
    const out = {
      window: normalizeQuotaWindow(b.window),
      disabled: Boolean(b.disabled),
      remainingFraction,
      remainingPct,
      resetTime: resetMs > 0 ? resetMs : null,
      resetSeconds,
    };
    if (bucketFetchedAt > 0) out.fetchedAt = bucketFetchedAt;
    if (typeof b.deltaPct === 'number' && Number.isFinite(b.deltaPct) &&
        b.deltaPct >= -100 && b.deltaPct <= 100 && Math.abs(b.deltaPct) >= 0.1) {
      out.deltaPct = Math.round(b.deltaPct * 10) / 10;
    }
    return out;
  }

  function pruneExpiredQuotaData(rawQuota, fetchedAt, nowMs = Date.now(), ttlMs = QUOTA_SNAPSHOT_TTL_MS) {
    const empty = {
      usable: false,
      expiredByTtl: false,
      groups: [],
      dualPools: [],
      hadDualPools: false,
      prunedWindows: 0,
      prunedWindowsByPool: new Map(),
      prunedResetWindowTsByPool: new Map(),
      activeWindowSig: '',
      raw: null,
    };
    if (
      !rawQuota ||
      typeof rawQuota !== 'object' ||
      Array.isArray(rawQuota) ||
      rawQuota.readFailed ||
      rawQuota.response?.readFailed ||
      rawQuota.isInitialized === false ||
      rawQuota.response?.isInitialized === false
    ) {
      return empty;
    }
    const rawGroups = rawQuota.response?.groups || rawQuota.groups;
    if (!Array.isArray(rawGroups)) return empty;
    const now = typeof nowMs === 'number' && Number.isFinite(nowMs) ? nowMs : Date.now();
    const ttl = typeof ttlMs === 'number' && Number.isFinite(ttlMs) && ttlMs > 0 ? ttlMs : 0;
    if (!isValidQuotaTimestamp(fetchedAt, now, ttl)) {
      const expiredByTtl = typeof fetchedAt === 'number' && Number.isFinite(fetchedAt) && fetchedAt > 0 && ttl > 0 && now - fetchedAt >= ttl;
      return { ...empty, expiredByTtl };
    }

    let usable = false;
    let hadDualPools = false;
    let prunedWindows = 0;
    const dualPools = [];
    const prunedGroups = [];
    const prunedWindowsByPool = new Map();
    const prunedResetWindowTsByPool = new Map();
    const cappedGroups = rawGroups.slice(0, QUOTA_SNAPSHOT_MAX_GROUPS);

    for (const g of cappedGroups) {
      if (!g || typeof g !== 'object' || Array.isArray(g) || !Array.isArray(g.buckets)) return empty;
      const poolKey = resolveQuotaPoolKey(g);
      let hadFive = false;
      let hadWeek = false;
      let five = false;
      let week = false;
      let groupPruned = 0;
      let groupSurvivingUsable = 0;
      const survivingBuckets = [];
      const cappedBuckets = g.buckets.slice(0, QUOTA_SNAPSHOT_MAX_BUCKETS);

      for (const b of cappedBuckets) {
        if (!b || typeof b !== 'object' || Array.isArray(b)) return empty;
        const win = normalizeQuotaWindow(b.window);
        const pct = readBucketRemainingPct(b);
        const enabledNumeric = !b.disabled && typeof pct === 'number';
        if (enabledNumeric) {
          if (win === '5h') hadFive = true;
          if (win === 'weekly') hadWeek = true;
        }
        if (isQuotaBucketExpired(b, fetchedAt, now, ttl)) {
          prunedWindows += 1;
          groupPruned += 1;
          if (!prunedWindowsByPool.has(poolKey)) prunedWindowsByPool.set(poolKey, new Set());
          prunedWindowsByPool.get(poolKey).add(win);
          const bFetched = typeof b.fetchedAt === 'number' && Number.isFinite(b.fetchedAt) && b.fetchedAt > 0
            ? b.fetchedAt
            : fetchedAt;
          const resetMs = readBucketResetMsSafe(b);
          if (!b.disabled && resetMs > 0 && now >= resetMs && isValidQuotaTimestamp(bFetched, now, ttl)) {
            if (!prunedResetWindowTsByPool.has(poolKey)) prunedResetWindowTsByPool.set(poolKey, new Map());
            const wm = prunedResetWindowTsByPool.get(poolKey);
            if (bFetched > (wm.get(win) || 0)) wm.set(win, bFetched);
          }
          continue;
        }
        survivingBuckets.push(b);
        if (enabledNumeric) {
          usable = true;
          groupSurvivingUsable += 1;
          if (win === '5h') five = true;
          if (win === 'weekly') week = true;
        }
      }
      if (hadFive && hadWeek) hadDualPools = true;
      if (groupPruned > 0 && groupSurvivingUsable === 0) continue;
      const gName = typeof g.displayName === 'string' && g.displayName
        ? g.displayName
        : typeof g.name === 'string' && g.name
        ? g.name
        : resolveSafePoolDisplayName(poolKey);
      if (five && week) dualPools.push(gName);
      const bucketSliced = cappedBuckets.length !== g.buckets.length;
      prunedGroups.push(groupPruned > 0 || bucketSliced ? { ...g, buckets: survivingBuckets } : g);
    }

    if (!usable) {
      return {
        usable: false,
        expiredByTtl: false,
        groups: [],
        dualPools: [],
        hadDualPools,
        prunedWindows,
        prunedWindowsByPool,
        prunedResetWindowTsByPool,
        activeWindowSig: '',
        raw: null,
      };
    }
    const groupsChanged = prunedWindows > 0 || cappedGroups.length !== rawGroups.length;
    return {
      usable: true,
      expiredByTtl: false,
      groups: prunedGroups,
      dualPools,
      hadDualPools,
      prunedWindows,
      prunedWindowsByPool,
      prunedResetWindowTsByPool,
      activeWindowSig: computeActiveWindowSig(prunedGroups),
      raw: groupsChanged ? { groups: prunedGroups } : rawQuota,
    };
  }

  function countPoolKeys(groups) {
    const counts = new Map();
    for (const g of groups || []) {
      const pk = resolveQuotaPoolKey(g);
      counts.set(pk, (counts.get(pk) || 0) + 1);
    }
    return counts;
  }

  function countBucketWindows(buckets) {
    const counts = new Map();
    for (const b of buckets || []) {
      const w = normalizeQuotaWindow(b?.window);
      counts.set(w, (counts.get(w) || 0) + 1);
    }
    return counts;
  }

  function sanitizeQuotaSnapshotFromRaw(
    rawQuota,
    {
      fetchedAt = 0,
      origin = 'native',
      accountKey = '',
      sessionKey = '',
      prevSnapshot = null,
      prunedWindowsByPool = null,
      nowMs = Date.now(),
      ttlMs = QUOTA_SNAPSHOT_TTL_MS,
    } = {},
  ) {
    if (!isValidQuotaTimestamp(fetchedAt, nowMs, ttlMs)) return null;
    const pruned = pruneExpiredQuotaData(rawQuota, fetchedAt, nowMs, ttlMs);
    if (!pruned.usable) return null;
    const mergedPrunedByPool = new Map(pruned.prunedWindowsByPool);
    if (prunedWindowsByPool instanceof Map) {
      for (const [pk, wins] of prunedWindowsByPool.entries()) {
        if (!mergedPrunedByPool.has(pk)) mergedPrunedByPool.set(pk, new Set());
        const target = mergedPrunedByPool.get(pk);
        for (const w of wins) target.add(w);
      }
    }

    const effectiveAccountKey = typeof accountKey === 'string' ? accountKey : '';
    const effectiveSessionKey = typeof sessionKey === 'string' && sessionKey
      ? sessionKey
      : effectiveAccountKey;

    // Re-validate & prune previous snapshot against nowMs before computing deltaPct.
    // Require a verified hashed accountKey: anonymous sessions without stable identity omit deltaPct.
    let validPrevGroups = null;
    let prevFetchedAt = 0;
    if (
      prevSnapshot &&
      typeof prevSnapshot === 'object' &&
      effectiveAccountKey &&
      QUOTA_ACCOUNT_KEY_RE.test(effectiveAccountKey) &&
      (prevSnapshot.accountKey || '') === effectiveAccountKey
    ) {
      const prevPruned = pruneExpiredQuotaData(
        prevSnapshot.raw || prevSnapshot,
        prevSnapshot.fetchedAt,
        nowMs,
        ttlMs,
      );
      if (prevPruned.usable) {
        validPrevGroups = prevPruned.groups;
        prevFetchedAt = prevSnapshot.fetchedAt;
      }
    }

    const prevPoolCounts = validPrevGroups ? countPoolKeys(validPrevGroups) : new Map();
    const prevGroupsByKey = new Map();
    if (validPrevGroups) {
      for (const pg of validPrevGroups) {
        const pk = resolveQuotaPoolKey(pg);
        if (prevPoolCounts.get(pk) === 1) prevGroupsByKey.set(pk, pg);
      }
    }

    const inPoolCounts = countPoolKeys(pruned.groups);
    const groups = [];
    for (const g of pruned.groups.slice(0, QUOTA_SNAPSHOT_MAX_GROUPS)) {
      const poolKey = resolveQuotaPoolKey(g);
      const rawName = typeof g.displayName === 'string' && g.displayName
        ? g.displayName.slice(0, 80)
        : typeof g.name === 'string' && g.name
        ? g.name.slice(0, 80)
        : resolveSafePoolDisplayName(poolKey);
      const prevGroup = inPoolCounts.get(poolKey) === 1 ? prevGroupsByKey.get(poolKey) || null : null;
      const inWinCounts = countBucketWindows(g.buckets);
      const prevWinCounts = prevGroup ? countBucketWindows(prevGroup.buckets) : new Map();
      const buckets = [];
      for (const b of (g.buckets || []).slice(0, QUOTA_SNAPSHOT_MAX_BUCKETS)) {
        const clean = sanitizeQuotaBucket(b, fetchedAt);
        if (!clean) continue;
        delete clean.deltaPct;
        if (
          prevGroup &&
          Array.isArray(prevGroup.buckets) &&
          typeof clean.remainingPct === 'number' &&
          !clean.disabled &&
          inWinCounts.get(clean.window) === 1 &&
          prevWinCounts.get(clean.window) === 1
        ) {
          const prevBucket = prevGroup.buckets.find(
            (pb) => pb && !pb.disabled && normalizeQuotaWindow(pb.window) === clean.window &&
              typeof readBucketRemainingPct(pb) === 'number',
          );
          if (prevBucket) {
            const prevPct = readBucketRemainingPct(prevBucket);
            const prevBucketTs = typeof prevBucket.fetchedAt === 'number' && Number.isFinite(prevBucket.fetchedAt) && prevBucket.fetchedAt > 0
              ? prevBucket.fetchedAt
              : prevFetchedAt;
            const inBucketTs = clean.fetchedAt || fetchedAt;
            if (inBucketTs === prevBucketTs) {
              if (
                typeof prevBucket.deltaPct === 'number' &&
                Number.isFinite(prevBucket.deltaPct) &&
                prevBucket.deltaPct >= -100 &&
                prevBucket.deltaPct <= 100 &&
                Math.abs(prevBucket.deltaPct) >= 0.1
              ) {
                clean.deltaPct = Math.round(prevBucket.deltaPct * 10) / 10;
              }
            } else if (inBucketTs > prevBucketTs) {
              const prevResetMs = readBucketResetMsSafe(prevBucket);
              const nextResetMs = readBucketResetMsSafe(clean);
              const crossedResetCycle =
                prevResetMs > 0 &&
                nextResetMs > 0 &&
                Math.abs(nextResetMs - prevResetMs) > QUOTA_RESET_CYCLE_SHIFT_MS;
              const prevAlreadyExpired = prevResetMs > 0 && nowMs >= prevResetMs;
              if (!crossedResetCycle && !prevAlreadyExpired) {
                const diff = Math.round((clean.remainingPct - prevPct) * 10) / 10;
                if (Math.abs(diff) >= 0.1 && diff >= -100 && diff <= 100) {
                  clean.deltaPct = diff;
                }
              }
            }
          }
        }
        buckets.push(clean);
      }
      groups.push({ poolKey, displayName: rawName, buckets });
    }

    return {
      version: 1,
      accountKey: effectiveAccountKey,
      sessionKey: effectiveSessionKey,
      fetchedAt,
      origin: origin === 'manual' ? 'manual' : 'native',
      hadDualPools: pruned.hadDualPools,
      dualPools: [...pruned.dualPools],
      activeWindowSig: computeActiveWindowSig(groups),
      prunedWindowsByPool: mergedPrunedByPool,
      groups,
      raw: { groups },
    };
  }

  // Merge valid unexpired pools and windows by per-bucket timestamp so a fresher
  // partial passive update takes effect without dropping unexpired secondary windows
  // or inheriting 'manual' origin onto subsequent passive reads.
  function mergeQuotaSnapshots(prevSnapshot, incomingSnapshot, nowMs = Date.now(), ttlMs = QUOTA_SNAPSHOT_TTL_MS) {
    if (!incomingSnapshot || typeof incomingSnapshot !== 'object' || !Array.isArray(incomingSnapshot.groups)) {
      return null;
    }
    const effectiveSessionKey = incomingSnapshot.sessionKey || incomingSnapshot.accountKey || '';
    const canMergePrev = Boolean(
      prevSnapshot &&
      typeof prevSnapshot === 'object' &&
      effectiveSessionKey &&
      (prevSnapshot.sessionKey || prevSnapshot.accountKey || '') === effectiveSessionKey &&
      (prevSnapshot.accountKey || '') === (incomingSnapshot.accountKey || ''),
    );
    if (!canMergePrev) return incomingSnapshot;

    const prevPruned = pruneExpiredQuotaData(
      prevSnapshot.raw || prevSnapshot,
      prevSnapshot.fetchedAt,
      nowMs,
      ttlMs,
    );
    if (!prevPruned.usable) return incomingSnapshot;

    const prevPoolCounts = countPoolKeys(prevPruned.groups);
    const inPoolCounts = countPoolKeys(incomingSnapshot.groups);
    const prevByKey = new Map();
    for (const pg of prevPruned.groups) {
      const pk = resolveQuotaPoolKey(pg);
      if (prevPoolCounts.get(pk) === 1) prevByKey.set(pk, pg);
    }

    const prunedInIncoming = incomingSnapshot.prunedWindowsByPool instanceof Map
      ? incomingSnapshot.prunedWindowsByPool
      : new Map();
    const mergedPrevKeys = new Set();
    const mergedGroups = [];

    for (const inGroup of incomingSnapshot.groups) {
      const pk = resolveQuotaPoolKey(inGroup);
      const prevGroup = inPoolCounts.get(pk) === 1 ? prevByKey.get(pk) || null : null;
      if (!prevGroup) {
        mergedGroups.push(inGroup);
        continue;
      }
      mergedPrevKeys.add(pk);
      const inWinCounts = countBucketWindows(inGroup.buckets);
      const prevWinCounts = countBucketWindows(prevGroup.buckets);
      const prevBucketByWin = new Map();
      for (const pb of prevGroup.buckets) {
        const w = normalizeQuotaWindow(pb.window);
        if (prevWinCounts.get(w) === 1) prevBucketByWin.set(w, pb);
      }

      const mergedBuckets = [];
      const seenWins = new Set();
      for (const inB of inGroup.buckets) {
        const w = normalizeQuotaWindow(inB.window);
        seenWins.add(w);
        const prevB = inWinCounts.get(w) === 1 ? prevBucketByWin.get(w) || null : null;
        if (prevB) {
          const inTs = typeof inB.fetchedAt === 'number' && inB.fetchedAt > 0 ? inB.fetchedAt : incomingSnapshot.fetchedAt;
          const prevTs = typeof prevB.fetchedAt === 'number' && prevB.fetchedAt > 0 ? prevB.fetchedAt : prevSnapshot.fetchedAt;
          if (prevTs > inTs) {
            const cleanPrev = sanitizeQuotaBucket(prevB, prevTs);
            if (cleanPrev) {
              mergedBuckets.push(cleanPrev);
              continue;
            }
          } else if (
            prevTs === inTs &&
            inB.deltaPct === undefined &&
            typeof prevB.deltaPct === 'number' &&
            Number.isFinite(prevB.deltaPct) &&
            prevB.deltaPct >= -100 &&
            prevB.deltaPct <= 100 &&
            Math.abs(prevB.deltaPct) >= 0.1
          ) {
            mergedBuckets.push({ ...inB, deltaPct: Math.round(prevB.deltaPct * 10) / 10 });
            continue;
          }
        }
        mergedBuckets.push(inB);
      }

      // Preserve still-unexpired windows from prevGroup that were omitted (not expired) in incoming.
      const explicitlyPrunedWins = prunedInIncoming.get(pk);
      for (const pb of prevGroup.buckets) {
        if (mergedBuckets.length >= QUOTA_SNAPSHOT_MAX_BUCKETS) break;
        const w = normalizeQuotaWindow(pb.window);
        if (seenWins.has(w) || prevWinCounts.get(w) !== 1) continue;
        if (explicitlyPrunedWins && explicitlyPrunedWins.has(w)) continue;
        const prevTs = typeof pb.fetchedAt === 'number' && pb.fetchedAt > 0 ? pb.fetchedAt : prevSnapshot.fetchedAt;
        if (isQuotaBucketExpired(pb, prevTs, nowMs, ttlMs)) continue;
        const cleanPrev = sanitizeQuotaBucket(pb, prevTs);
        if (cleanPrev) {
          mergedBuckets.push(cleanPrev);
          seenWins.add(w);
        }
      }

      mergedGroups.push({
        poolKey: pk,
        displayName: inGroup.displayName || prevGroup.displayName || resolveSafePoolDisplayName(pk),
        buckets: mergedBuckets,
      });
    }

    // Preserve unexpired separate pools from prevSnapshot that were omitted in a partial update,
    // while excluding any windows explicitly pruned as expired in the incoming payload.
    for (const pg of prevPruned.groups) {
      if (mergedGroups.length >= QUOTA_SNAPSHOT_MAX_GROUPS) break;
      const pk = resolveQuotaPoolKey(pg);
      if (mergedPrevKeys.has(pk) || inPoolCounts.has(pk)) continue;
      const explicitlyPrunedWins = prunedInIncoming.get(pk);
      const cleanBuckets = [];
      for (const pb of (pg.buckets || []).slice(0, QUOTA_SNAPSHOT_MAX_BUCKETS)) {
        const w = normalizeQuotaWindow(pb?.window);
        if (explicitlyPrunedWins && explicitlyPrunedWins.has(w)) continue;
        const pbTs = typeof pb?.fetchedAt === 'number' && pb.fetchedAt > 0 ? pb.fetchedAt : prevSnapshot.fetchedAt;
        if (isQuotaBucketExpired(pb, pbTs, nowMs, ttlMs)) continue;
        const clean = sanitizeQuotaBucket(pb, pbTs);
        if (clean) cleanBuckets.push(clean);
      }
      if (cleanBuckets.length > 0 && cleanBuckets.some((b) => !b.disabled && typeof b.remainingPct === 'number')) {
        mergedGroups.push({
          poolKey: pk,
          displayName: pg.displayName || pg.name || resolveSafePoolDisplayName(pk),
          buckets: cleanBuckets,
        });
      }
    }

    const dualPools = [];
    for (const g of mergedGroups) {
      let five = false;
      let week = false;
      for (const b of g.buckets) {
        if (!b.disabled && typeof b.remainingPct === 'number') {
          if (b.window === '5h') five = true;
          if (b.window === 'weekly') week = true;
        }
      }
      if (five && week) dualPools.push(g.displayName);
    }

    return {
      version: 1,
      accountKey: incomingSnapshot.accountKey,
      sessionKey: effectiveSessionKey,
      fetchedAt: Math.max(prevSnapshot.fetchedAt || 0, incomingSnapshot.fetchedAt || 0),
      origin: incomingSnapshot.origin === 'manual' ? 'manual' : 'native',
      hadDualPools: Boolean(dualPools.length > 0 || incomingSnapshot.hadDualPools),
      dualPools,
      activeWindowSig: computeActiveWindowSig(mergedGroups),
      groups: mergedGroups,
      raw: { groups: mergedGroups },
    };
  }

  function pruneWindowsFromQuotaSnapshot(snapshot, prunedWindowsByPool) {
    if (!snapshot || typeof snapshot !== 'object' || !Array.isArray(snapshot.groups)) {
      return { usable: false, changed: false, snapshot: null };
    }
    if (!(prunedWindowsByPool instanceof Map) || prunedWindowsByPool.size === 0) {
      return { usable: true, changed: false, snapshot };
    }
    let changed = false;
    let usable = false;
    const nextGroups = [];
    const dualPools = [];
    for (const g of snapshot.groups) {
      if (!g || typeof g !== 'object' || !Array.isArray(g.buckets)) continue;
      const pk = resolveQuotaPoolKey(g);
      const prunedWins = prunedWindowsByPool.get(pk);
      const keptBuckets = [];
      let groupRemoved = 0;
      let groupUsable = 0;
      let five = false;
      let week = false;
      for (const b of g.buckets) {
        const w = normalizeQuotaWindow(b?.window);
        if (prunedWins && prunedWins.has(w)) {
          changed = true;
          groupRemoved += 1;
          continue;
        }
        keptBuckets.push(b);
        if (!b?.disabled && typeof readBucketRemainingPct(b) === 'number') {
          usable = true;
          groupUsable += 1;
          if (w === '5h') five = true;
          if (w === 'weekly') week = true;
        }
      }
      if (groupRemoved > 0 && groupUsable === 0) continue;
      if (keptBuckets.length === 0) continue;
      if (five && week) dualPools.push(g.displayName || g.name || resolveSafePoolDisplayName(pk));
      nextGroups.push(groupRemoved > 0 ? { ...g, buckets: keptBuckets } : g);
    }
    if (!changed) return { usable: true, changed: false, snapshot };
    if (!usable || nextGroups.length === 0) {
      return { usable: false, changed: true, snapshot: null };
    }
    return {
      usable: true,
      changed: true,
      snapshot: {
        ...snapshot,
        groups: nextGroups,
        raw: { groups: nextGroups },
        dualPools,
        activeWindowSig: computeActiveWindowSig(nextGroups),
      },
    };
  }

  function pruneExpiredWindowTombstones(tombstones, nowMs = Date.now(), ttlMs = QUOTA_SNAPSHOT_TTL_MS) {
    const out = new Map();
    if (!tombstones) return out;
    const now = typeof nowMs === 'number' && Number.isFinite(nowMs) ? nowMs : Date.now();
    const ttl = typeof ttlMs === 'number' && Number.isFinite(ttlMs) && ttlMs > 0 ? ttlMs : QUOTA_SNAPSHOT_TTL_MS;
    const entries = tombstones instanceof Map
      ? Array.from(tombstones.entries())
      : (typeof tombstones === 'object' && !Array.isArray(tombstones) ? Object.entries(tombstones) : []);
    const validPools = [];
    for (const [pk, winVal] of entries.slice(0, QUOTA_SNAPSHOT_MAX_GROUPS * 2)) {
      if (typeof pk !== 'string' || !QUOTA_POOL_KEY_RE.test(pk) || !winVal) continue;
      const winEntries = winVal instanceof Map
        ? Array.from(winVal.entries())
        : (typeof winVal === 'object' && !Array.isArray(winVal) ? Object.entries(winVal) : []);
      const cleanWinMap = new Map();
      let maxTs = 0;
      for (const [w, ts] of winEntries.slice(0, QUOTA_SNAPSHOT_MAX_BUCKETS)) {
        if (typeof w !== 'string' || !QUOTA_WINDOW_ENUM.has(w)) continue;
        if (typeof ts !== 'number' || !isValidQuotaTimestamp(ts, now, ttl)) continue;
        cleanWinMap.set(w, ts);
        if (ts > maxTs) maxTs = ts;
      }
      if (cleanWinMap.size > 0) validPools.push([pk, cleanWinMap, maxTs]);
    }
    validPools.sort((a, b) => b[2] - a[2]);
    for (const [pk, winMap] of validPools.slice(0, QUOTA_SNAPSHOT_MAX_GROUPS)) {
      out.set(pk, winMap);
    }
    return out;
  }

  function mergeExpiredWindowTombstones(target, incoming, nowMs = Date.now(), ttlMs = QUOTA_SNAPSHOT_TTL_MS) {
    const base = pruneExpiredWindowTombstones(target, nowMs, ttlMs);
    const inc = pruneExpiredWindowTombstones(incoming, nowMs, ttlMs);
    for (const [pk, winMap] of inc.entries()) {
      if (!base.has(pk)) base.set(pk, new Map());
      const dest = base.get(pk);
      for (const [w, ts] of winMap.entries()) {
        const prev = dest.get(w) || 0;
        if (ts > prev) dest.set(w, ts);
      }
    }
    return pruneExpiredWindowTombstones(base, nowMs, ttlMs);
  }

  function parsePersistedExpiredWindowTombstonesStrict(raw, nowMs, ttlMs) {
    const out = new Map();
    if (raw === undefined || raw === null) return { tombstones: out, hadInvalid: false };
    if (typeof raw !== 'object' || Array.isArray(raw)) return { tombstones: out, hadInvalid: true };
    const entries = Object.entries(raw);
    let hadInvalid = entries.length > QUOTA_SNAPSHOT_MAX_GROUPS;
    for (const [pk, winObj] of entries.slice(0, QUOTA_SNAPSHOT_MAX_GROUPS)) {
      if (typeof pk !== 'string' || !QUOTA_POOL_KEY_RE.test(pk) || !winObj || typeof winObj !== 'object' || Array.isArray(winObj)) {
        hadInvalid = true;
        continue;
      }
      const winEntries = Object.entries(winObj);
      if (winEntries.length > QUOTA_SNAPSHOT_MAX_BUCKETS) hadInvalid = true;
      const winMap = new Map();
      for (const [w, ts] of winEntries.slice(0, QUOTA_SNAPSHOT_MAX_BUCKETS)) {
        if (typeof w !== 'string' || !QUOTA_WINDOW_ENUM.has(w) || typeof ts !== 'number' || !isValidQuotaTimestamp(ts, nowMs, ttlMs)) {
          hadInvalid = true;
          continue;
        }
        winMap.set(w, ts);
      }
      if (winMap.size > 0) out.set(pk, winMap);
      else hadInvalid = true;
    }
    return { tombstones: out, hadInvalid };
  }

  function maxExpiredWindowTombstoneTs(tombstones) {
    let maxTs = 0;
    if (!tombstones) return 0;
    const entries = tombstones instanceof Map
      ? tombstones.values()
      : (typeof tombstones === 'object' && !Array.isArray(tombstones) ? Object.values(tombstones) : []);
    for (const winVal of entries) {
      if (!winVal) continue;
      const vals = winVal instanceof Map
        ? winVal.values()
        : (typeof winVal === 'object' && !Array.isArray(winVal) ? Object.values(winVal) : []);
      for (const ts of vals) {
        if (typeof ts === 'number' && Number.isFinite(ts) && ts > maxTs) maxTs = ts;
      }
    }
    return maxTs;
  }

  function serializeExpiredWindowTombstones(tombstones) {
    if (!tombstones) return undefined;
    const entries = tombstones instanceof Map
      ? Array.from(tombstones.entries())
      : (typeof tombstones === 'object' && !Array.isArray(tombstones) ? Object.entries(tombstones) : []);
    const out = {};
    let poolCount = 0;
    for (const [pk, winVal] of entries) {
      if (poolCount >= QUOTA_SNAPSHOT_MAX_GROUPS) break;
      if (typeof pk !== 'string' || !QUOTA_POOL_KEY_RE.test(pk) || !winVal) continue;
      const winEntries = winVal instanceof Map
        ? Array.from(winVal.entries())
        : (typeof winVal === 'object' && !Array.isArray(winVal) ? Object.entries(winVal) : []);
      const obj = {};
      let winCount = 0;
      for (const [w, ts] of winEntries) {
        if (winCount >= QUOTA_SNAPSHOT_MAX_BUCKETS) break;
        if (typeof w !== 'string' || !QUOTA_WINDOW_ENUM.has(w)) continue;
        if (typeof ts !== 'number' || !Number.isFinite(ts) || ts <= 0) continue;
        obj[w] = ts;
        winCount += 1;
      }
      if (winCount > 0) {
        out[pk] = obj;
        poolCount += 1;
      }
    }
    return poolCount > 0 ? out : undefined;
  }

  function parsePersistedQuotaBucketStrict(rawBucket, entryFetchedAt, nowMs, ttlMs) {
    if (!rawBucket || typeof rawBucket !== 'object' || Array.isArray(rawBucket)) return { valid: false, expired: false, bucket: null };
    if (typeof rawBucket.window !== 'string' || !QUOTA_WINDOW_ENUM.has(rawBucket.window)) {
      return { valid: false, expired: false, bucket: null };
    }
    if (rawBucket.disabled !== undefined && typeof rawBucket.disabled !== 'boolean') {
      return { valid: false, expired: false, bucket: null };
    }
    const disabled = Boolean(rawBucket.disabled);
    let remainingFraction = null;
    if (rawBucket.remainingFraction === null) {
      if (!disabled) return { valid: false, expired: false, bucket: null };
    } else if (
      typeof rawBucket.remainingFraction === 'number' &&
      Number.isFinite(rawBucket.remainingFraction) &&
      rawBucket.remainingFraction >= 0 &&
      rawBucket.remainingFraction <= 1
    ) {
      remainingFraction = rawBucket.remainingFraction;
    } else {
      return { valid: false, expired: false, bucket: null };
    }

    let resetTime = null;
    if (rawBucket.resetTime !== undefined && rawBucket.resetTime !== null) {
      if (typeof rawBucket.resetTime !== 'number' || !Number.isFinite(rawBucket.resetTime) || rawBucket.resetTime <= 0) {
        return { valid: false, expired: false, bucket: null };
      }
      resetTime = Math.floor(rawBucket.resetTime);
    }

    let bucketFetchedAt = entryFetchedAt;
    if (rawBucket.fetchedAt !== undefined) {
      if (typeof rawBucket.fetchedAt !== 'number' || !isValidQuotaTimestamp(rawBucket.fetchedAt, nowMs, ttlMs)) {
        return { valid: false, expired: true, bucket: null };
      }
      bucketFetchedAt = rawBucket.fetchedAt;
    }

    let deltaPct;
    let droppedInvalidDelta = false;
    if (rawBucket.deltaPct !== undefined) {
      if (
        typeof rawBucket.deltaPct === 'number' &&
        Number.isFinite(rawBucket.deltaPct) &&
        rawBucket.deltaPct >= -100 &&
        rawBucket.deltaPct <= 100 &&
        Math.abs(rawBucket.deltaPct) >= 0.1
      ) {
        deltaPct = Math.round(rawBucket.deltaPct * 10) / 10;
      } else {
        droppedInvalidDelta = true;
      }
    }

    const hydrated = {
      window: rawBucket.window,
      disabled,
      remainingFraction,
      remainingPct: remainingFraction === null ? null : fractionToPct(remainingFraction),
      resetTime,
      resetSeconds: resetTime ? Math.floor(resetTime / 1000) : 0,
      fetchedAt: bucketFetchedAt,
    };
    if (deltaPct !== undefined) hydrated.deltaPct = deltaPct;
    if (isQuotaBucketExpired(hydrated, bucketFetchedAt, nowMs, ttlMs)) {
      const expiredByReset = Boolean(
        !hydrated.disabled &&
        hydrated.resetTime !== null &&
        hydrated.resetTime > 0 &&
        nowMs >= hydrated.resetTime &&
        isValidQuotaTimestamp(bucketFetchedAt, nowMs, ttlMs),
      );
      return {
        valid: true,
        expired: true,
        expiredByReset,
        expiredWindow: hydrated.window,
        expiredFetchedAt: bucketFetchedAt,
        bucket: null,
      };
    }
    return { valid: true, expired: false, droppedInvalidDelta, bucket: hydrated };
  }

  function parseQuotaSnapshotEnvelope(rawJson, nowMs = Date.now(), ttlMs = QUOTA_SNAPSHOT_TTL_MS) {
    const empty = { version: 1, accounts: {}, hadInvalidOrExpired: false };
    if (typeof rawJson !== 'string' || !rawJson.trim()) return empty;
    let parsed;
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      return { ...empty, hadInvalidOrExpired: true };
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || parsed.version !== 1 ||
        !parsed.accounts || typeof parsed.accounts !== 'object' || Array.isArray(parsed.accounts)) {
      return { ...empty, hadInvalidOrExpired: true };
    }

    const rawEntries = Object.entries(parsed.accounts);
    let hadInvalidOrExpired = rawEntries.length > QUOTA_SNAPSHOT_MAX_RAW_ACCOUNTS;
    const validEntries = [];

    for (const [acctKey, entry] of rawEntries.slice(0, QUOTA_SNAPSHOT_MAX_RAW_ACCOUNTS)) {
      try {
        if (!QUOTA_ACCOUNT_KEY_RE.test(acctKey) || !entry || typeof entry !== 'object' || Array.isArray(entry)) {
          hadInvalidOrExpired = true;
          continue;
        }
        const fetchedAt = entry.fetchedAt;
        const origin = entry.origin === 'manual' ? 'manual' : entry.origin === 'native' ? 'native' : '';
        if (typeof fetchedAt !== 'number' || !isValidQuotaTimestamp(fetchedAt, nowMs, ttlMs) || !origin || !Array.isArray(entry.groups)) {
          hadInvalidOrExpired = true;
          continue;
        }
        if (entry.groups.length > QUOTA_SNAPSHOT_MAX_GROUPS) hadInvalidOrExpired = true;
        const parsedTomb = parsePersistedExpiredWindowTombstonesStrict(entry.expiredWindows, nowMs, ttlMs);
        if (parsedTomb.hadInvalid) hadInvalidOrExpired = true;
        const tombstones = parsedTomb.tombstones;

        const usedKindCounts = new Map();
        const sanitizedGroups = [];
        const dualPools = [];
        let usable = false;
        let entryMalformed = false;

        for (const g of entry.groups.slice(0, QUOTA_SNAPSHOT_MAX_GROUPS)) {
          if (!g || typeof g !== 'object' || Array.isArray(g) ||
              typeof g.poolKey !== 'string' || !QUOTA_POOL_KEY_RE.test(g.poolKey) ||
              !Array.isArray(g.buckets)) {
            hadInvalidOrExpired = true;
            entryMalformed = true;
            break;
          }
          if (g.buckets.length > QUOTA_SNAPSHOT_MAX_BUCKETS) hadInvalidOrExpired = true;
          const poolTombstones = tombstones.get(g.poolKey);
          const buckets = [];
          let groupPruned = 0;
          let groupUsable = 0;
          let five = false;
          let week = false;
          for (const rawB of g.buckets.slice(0, QUOTA_SNAPSHOT_MAX_BUCKETS)) {
            const res = parsePersistedQuotaBucketStrict(rawB, fetchedAt, nowMs, ttlMs);
            if (!res.valid) {
              hadInvalidOrExpired = true;
              entryMalformed = true;
              break;
            }
            if (res.expired) {
              hadInvalidOrExpired = true;
              groupPruned += 1;
              if (res.expiredByReset) {
                if (!tombstones.has(g.poolKey)) tombstones.set(g.poolKey, new Map());
                const wm = tombstones.get(g.poolKey);
                if (res.expiredFetchedAt > (wm.get(res.expiredWindow) || 0)) {
                  wm.set(res.expiredWindow, res.expiredFetchedAt);
                }
              }
              continue;
            }
            const tombTs = poolTombstones ? (poolTombstones.get(res.bucket.window) || 0) : 0;
            if (tombTs > 0 && res.bucket.fetchedAt <= tombTs) {
              hadInvalidOrExpired = true;
              groupPruned += 1;
              continue;
            }
            if (res.droppedInvalidDelta) hadInvalidOrExpired = true;
            buckets.push(res.bucket);
            if (!res.bucket.disabled && typeof res.bucket.remainingPct === 'number') {
              usable = true;
              groupUsable += 1;
              if (res.bucket.window === '5h') five = true;
              if (res.bucket.window === 'weekly') week = true;
            }
          }
          if (entryMalformed) break;
          if (groupPruned > 0 && groupUsable === 0) continue;
          if (buckets.length === 0) continue;
          const displayName = resolveSafePoolDisplayName(g.poolKey, usedKindCounts);
          if (five && week) dualPools.push(displayName);
          sanitizedGroups.push({ poolKey: g.poolKey, displayName, buckets });
        }

        if (entryMalformed) {
          hadInvalidOrExpired = true;
          continue;
        }
        if (!usable || sanitizedGroups.length === 0) {
          if (tombstones.size > 0) {
            if (entry.groups.length > 0) hadInvalidOrExpired = true;
            const tombTs = maxExpiredWindowTombstoneTs(tombstones);
            validEntries.push([
              acctKey,
              {
                version: 1,
                accountKey: acctKey,
                sessionKey: acctKey,
                fetchedAt: tombTs > 0 ? tombTs : fetchedAt,
                origin: 'native',
                tombstoneOnly: true,
                hadDualPools: false,
                dualPools: [],
                activeWindowSig: '',
                expiredWindowTombstones: tombstones,
                groups: [],
              },
            ]);
            continue;
          }
          hadInvalidOrExpired = true;
          continue;
        }
        validEntries.push([
          acctKey,
          {
            version: 1,
            accountKey: acctKey,
            sessionKey: acctKey,
            fetchedAt,
            origin,
            tombstoneOnly: false,
            hadDualPools: dualPools.length > 0,
            dualPools,
            activeWindowSig: computeActiveWindowSig(sanitizedGroups),
            expiredWindowTombstones: tombstones,
            groups: sanitizedGroups,
          },
        ]);
      } catch {
        hadInvalidOrExpired = true;
      }
    }

    validEntries.sort((a, b) => b[1].fetchedAt - a[1].fetchedAt);
    if (validEntries.length > QUOTA_SNAPSHOT_MAX_ACCOUNTS) {
      validEntries.length = QUOTA_SNAPSHOT_MAX_ACCOUNTS;
      hadInvalidOrExpired = true;
    }
    const accounts = {};
    for (const [k, v] of validEntries) accounts[k] = v;
    return { version: 1, accounts, hadInvalidOrExpired };
  }

  // Strictly PII-free persisted schema: ONLY opaque poolKey + allowlisted enum/numeric/boolean fields.
  // NEVER persists group displayName, group name, bucketId, or bucket displayName.
  function serializeQuotaSnapshotForStorage(snapshot) {
    if (!snapshot || typeof snapshot !== 'object' || !Array.isArray(snapshot.groups)) return null;
    const fetchedAt = snapshot.fetchedAt;
    if (typeof fetchedAt !== 'number' || !Number.isFinite(fetchedAt) || fetchedAt <= 0) return null;
    const origin = snapshot.origin === 'manual' ? 'manual' : 'native';
    const groups = [];
    for (const g of snapshot.groups.slice(0, QUOTA_SNAPSHOT_MAX_GROUPS)) {
      if (!g || typeof g !== 'object' || Array.isArray(g) || !Array.isArray(g.buckets)) continue;
      const poolKey = resolveQuotaPoolKey(g);
      if (!QUOTA_POOL_KEY_RE.test(poolKey)) continue;
      const buckets = [];
      for (const b of g.buckets.slice(0, QUOTA_SNAPSHOT_MAX_BUCKETS)) {
        const clean = sanitizeQuotaBucket(b, fetchedAt);
        if (!clean) continue;
        if (!clean.disabled && clean.remainingFraction === null) continue;
        const serB = {
          window: clean.window,
          remainingFraction: clean.remainingFraction,
        };
        if (clean.resetTime && clean.resetTime > 0) serB.resetTime = clean.resetTime;
        if (clean.fetchedAt && clean.fetchedAt > 0 && clean.fetchedAt !== fetchedAt) {
          serB.fetchedAt = clean.fetchedAt;
        }
        if (clean.disabled) serB.disabled = true;
        if (typeof clean.deltaPct === 'number' && Number.isFinite(clean.deltaPct) &&
            clean.deltaPct >= -100 && clean.deltaPct <= 100 && Math.abs(clean.deltaPct) >= 0.1) {
          serB.deltaPct = clean.deltaPct;
        }
        buckets.push(serB);
      }
      if (buckets.length > 0) groups.push({ poolKey, buckets });
    }
    const serTombstones = serializeExpiredWindowTombstones(snapshot.expiredWindowTombstones || snapshot.expiredWindows);
    if (groups.length === 0) {
      if (!serTombstones) return null;
      const tombTs = maxExpiredWindowTombstoneTs(serTombstones);
      return {
        fetchedAt: tombTs > 0 ? tombTs : fetchedAt,
        origin: 'native',
        groups: [],
        expiredWindows: serTombstones,
      };
    }
    const out = {
      fetchedAt,
      origin,
      groups,
    };
    if (serTombstones) out.expiredWindows = serTombstones;
    return out;
  }

  function loadPersistedQuotaSnapshot(storage, accountKey, nowMs = Date.now(), ttlMs = QUOTA_SNAPSHOT_TTL_MS, opts = {}) {
    if (!storage || typeof storage.getItem !== 'function' || typeof accountKey !== 'string' || !QUOTA_ACCOUNT_KEY_RE.test(accountKey)) {
      return null;
    }
    let raw = null;
    try {
      raw = storage.getItem(QUOTA_SNAPSHOT_STORAGE_KEY);
    } catch {
      return null;
    }
    if (!raw) return null;
    const env = parseQuotaSnapshotEnvelope(raw, nowMs, ttlMs);
    if (env.hadInvalidOrExpired) {
      try {
        const remainingKeys = Object.keys(env.accounts);
        if (remainingKeys.length === 0) {
          if (typeof storage.removeItem === 'function') storage.removeItem(QUOTA_SNAPSHOT_STORAGE_KEY);
          else if (typeof storage.setItem === 'function') storage.setItem(QUOTA_SNAPSHOT_STORAGE_KEY, JSON.stringify({ version: 1, accounts: {} }));
        } else if (typeof storage.setItem === 'function') {
          const compactAccounts = {};
          for (const k of remainingKeys) {
            const ser = serializeQuotaSnapshotForStorage(env.accounts[k]);
            if (ser) compactAccounts[k] = ser;
          }
          storage.setItem(QUOTA_SNAPSHOT_STORAGE_KEY, JSON.stringify({ version: 1, accounts: compactAccounts }));
        }
      } catch {}
    }
    const hit = Object.prototype.hasOwnProperty.call(env.accounts, accountKey) ? env.accounts[accountKey] : null;
    if (!hit) return null;
    if (hit.tombstoneOnly) {
      if (!opts || !opts.includeTombstoneOnly) return null;
      return { ...hit, raw: null };
    }
    return { ...hit, raw: { groups: hit.groups } };
  }

  function savePersistedQuotaSnapshot(storage, accountKey, snapshot, nowMs = Date.now(), ttlMs = QUOTA_SNAPSHOT_TTL_MS) {
    if (!storage || typeof storage.setItem !== 'function' || typeof accountKey !== 'string' || !QUOTA_ACCOUNT_KEY_RE.test(accountKey)) {
      return false;
    }
    let existingRaw = null;
    try {
      existingRaw = typeof storage.getItem === 'function' ? storage.getItem(QUOTA_SNAPSHOT_STORAGE_KEY) : null;
    } catch {
      existingRaw = null;
    }
    const env = parseQuotaSnapshotEnvelope(existingRaw, nowMs, ttlMs);
    const nextAccounts = {};
    for (const [k, v] of Object.entries(env.accounts)) {
      if (k === accountKey) continue;
      const ser = serializeQuotaSnapshotForStorage(v);
      if (ser) nextAccounts[k] = ser;
    }
    if (snapshot) {
      const cleanTombstones = pruneExpiredWindowTombstones(
        snapshot.expiredWindowTombstones || snapshot.expiredWindows,
        nowMs,
        ttlMs,
      );
      const pruned = pruneExpiredQuotaData(snapshot.raw || snapshot, snapshot.fetchedAt, nowMs, ttlMs);
      if (pruned.usable) {
        const ser = serializeQuotaSnapshotForStorage({
          fetchedAt: snapshot.fetchedAt,
          origin: snapshot.origin,
          groups: pruned.groups,
          expiredWindowTombstones: cleanTombstones,
        });
        if (ser) nextAccounts[accountKey] = ser;
      } else if (cleanTombstones.size > 0) {
        const tombTs = maxExpiredWindowTombstoneTs(cleanTombstones);
        const ser = serializeQuotaSnapshotForStorage({
          fetchedAt: tombTs,
          origin: 'native',
          groups: [],
          expiredWindowTombstones: cleanTombstones,
        });
        if (ser) nextAccounts[accountKey] = ser;
      }
    }
    const entries = Object.entries(nextAccounts).sort((a, b) => b[1].fetchedAt - a[1].fetchedAt);
    const bounded = {};
    for (const [k, v] of entries.slice(0, QUOTA_SNAPSHOT_MAX_ACCOUNTS)) bounded[k] = v;
    try {
      if (Object.keys(bounded).length === 0 && typeof storage.removeItem === 'function') {
        storage.removeItem(QUOTA_SNAPSHOT_STORAGE_KEY);
      } else {
        storage.setItem(QUOTA_SNAPSHOT_STORAGE_KEY, JSON.stringify({ version: 1, accounts: bounded }));
      }
      return true;
    } catch {
      return false;
    }
  }

  function fmtQuotaAge(fetchedAt, nowMs = Date.now(), langOrZh = 'zh-CN') {
    const ts = Number(fetchedAt || 0);
    if (!(Number.isFinite(ts) && ts > 0)) return '';
    const now = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
    const sec = Math.max(0, Math.floor((now - ts) / 1000));
    const l = resolveLang(langOrZh);
    if (sec < 45) {
      if (l === 'zh-CN') return '刚刚';
      if (l === 'zh-TW') return '剛剛';
      if (l === 'yue') return '啱啱';
      if (l === 'ja') return 'たった今';
      return 'just now';
    }
    if (sec < 3600) {
      const m = Math.max(1, Math.floor(sec / 60));
      if (l === 'zh-CN') return `${m}分钟前`;
      if (l === 'zh-TW') return `${m}分鐘前`;
      if (l === 'yue') return `${m}分鐘前`;
      if (l === 'ja') return `${m}分前`;
      return `${m}m ago`;
    }
    const h = Math.floor(sec / 3600);
    if (l === 'zh-CN') return `${h}小时前`;
    if (l === 'zh-TW') return `${h}小時前`;
    if (l === 'yue') return `${h}個鐘前`;
    if (l === 'ja') return `${h}時間前`;
    return `${h}h ago`;
  }

  function fmtQuotaDelta(deltaPct) {
    if (typeof deltaPct !== 'number' || !Number.isFinite(deltaPct) || Math.abs(deltaPct) < 0.1) return '';
    const rounded = Math.round(deltaPct * 10) / 10;
    if (rounded === 0) return '';
    const numStr = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
    return (rounded > 0 ? '+' : '') + numStr + '%';
  }

  function unwrapUserStatus(userStatusOrState) {
    let cur = userStatusOrState;
    for (
      let depth = 0;
      depth < 3 && cur && typeof cur === 'object' && cur.userStatus && typeof cur.userStatus === 'object';
      depth += 1
    ) {
      cur = cur.userStatus;
    }
    return cur && typeof cur === 'object' ? cur : null;
  }

  function normalizeQuotaFamilyName(label) {
    return String(label || '')
      .replace(/\s*\((?:Low|Medium|Med|High|XHigh|Extra|Max|Thinking|Minimal|Light|None|Off|Ultra)\)\s*$/i, '')
      .replace(/\s+(?:Low|Medium|Med|High|XHigh|Extra|Max|Thinking|Minimal|Light|None|Off|Ultra)\s*$/i, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function includesNormalizedModelToken(haystack, needle) {
    if (!haystack || !needle) return false;
    const isTokenChar = (ch) => /[a-z0-9._-]/i.test(ch);
    let idx = haystack.indexOf(needle);
    while (idx !== -1) {
      const before = idx > 0 ? haystack[idx - 1] : '';
      const after = idx + needle.length < haystack.length ? haystack[idx + needle.length] : '';
      if ((!before || !isTokenChar(before)) && (!after || !isTokenChar(after))) {
        return true;
      }
      idx = haystack.indexOf(needle, idx + 1);
    }
    return false;
  }

  function classifyQuotaFallbackProvider(label, modelIdStr) {
    const text = `${String(label || '')} ${String(modelIdStr || '')}`;
    if (/\b(?:claude|sonnet|opus|haiku|gpt|openai)\b/i.test(text)) return 'claude_gpt';
    if (/\b(?:gemini|orchestrator)\b/i.test(text)) return 'gemini';
    return '';
  }

  function deriveFallbackPoolName(provider, families, usedNames) {
    if (!Array.isArray(families) || families.length <= 1) {
      return families?.[0] || '';
    }
    let candidate = '';
    if (provider === 'claude_gpt') {
      const hasClaude = families.some((f) => /\b(?:claude|sonnet|opus|haiku)\b/i.test(f));
      const hasGpt = families.some((f) => /\b(?:gpt|openai)\b/i.test(f));
      candidate = hasClaude && hasGpt ? 'Claude / GPT' : hasClaude ? 'Claude' : hasGpt ? 'GPT' : families[0];
    } else if (provider === 'gemini') {
      if (families.every((f) => /\bflash\b/i.test(f))) candidate = 'Gemini Flash';
      else if (families.every((f) => /\bargon\b/i.test(f))) candidate = 'Gemini 4 Argon';
      else candidate = 'Gemini';
    } else {
      candidate = families[0];
    }
    if (!usedNames || !usedNames.has(candidate)) return candidate;
    const withLead = `${candidate} (${families[0]})`;
    if (!usedNames.has(withLead)) return withLead;
    let idx = 2;
    while (usedNames.has(`${candidate} #${idx}`)) idx += 1;
    return `${candidate} #${idx}`;
  }

  // Classify only real, enabled buckets. Five-hour and weekly buckets in two
  // different groups are not a dual-window pool.
  const quotaCoverageByData = new WeakMap();
  function quotaCoverage(data) {
    if (!data || typeof data !== 'object' || data.readFailed || data.response?.readFailed ||
        data.isInitialized === false || data.response?.isInitialized === false) return null;
    // Immutable RTK data is shared by all HUD readers. Don't walk its buckets
    // again on each render, nor retain evicted entries.
    if (quotaCoverageByData.has(data)) return quotaCoverageByData.get(data);
    const groups = data.response?.groups || data.groups;
    if (!Array.isArray(groups)) return null;
    let usable = false;
    const dualPools = [];
    for (const g of groups) {
      if (!Array.isArray(g?.buckets)) return null;
      let five = false, week = false;
      for (const b of g.buckets) {
        if (!b || typeof b !== 'object') return null;
        if (b.disabled || readBucketRemainingPct(b) === null) continue;
        usable = true;
        if (b.window === '5h') five = true;
        if (b.window === 'weekly') week = true;
      }
      if (five && week) dualPools.push(String(g.displayName || g.name || ''));
    }
    const result = usable ? dualPools : null;
    quotaCoverageByData.set(data, result);
    return result;
  }

  // Passively read host Redux quota cache without triggering network requests.
  // Matches Antigravity v2.37+ RTK Query slice `modelQuotaApi.queries` (endpoint `getModelQuota`, key `all`)
  // and falls back to `userStatus.cascadeModelConfigData.clientModelConfigs` when `queries` is cold.
  // Applies the exact same TTL and per-window resetTime expiry rules as persisted Studio snapshots.
  function extractHostQuotaCache(storeState, opts = {}) {
    if (!storeState || typeof storeState !== 'object') {
      return { raw: null, sourceRawRef: null, requestId: '', activeWindowSig: '', source: 'none', updatedAt: 0, readFailed: false, cacheKey: '' };
    }
    const nowMs = typeof opts?.nowMs === 'number' && Number.isFinite(opts.nowMs) ? opts.nowMs : Date.now();
    const ttlMs = typeof opts?.ttlMs === 'number' && Number.isFinite(opts.ttlMs) && opts.ttlMs > 0
      ? opts.ttlMs
      : QUOTA_SNAPSHOT_TTL_MS;
    const isEntryExcluded = typeof opts?.isEntryExcluded === 'function' ? opts.isEntryExcluded : null;
    const queries = storeState.modelQuotaApi?.queries;
    // Map<poolKey, Map<window, latestExplicitExpiryTs>> seeded with persisted/in-memory tombstones
    const expiredWindowTsByPool = pruneExpiredWindowTombstones(opts?.expiredWindowTombstones, nowMs, ttlMs);
    let maxExpiredTs = 0;
    for (const winMap of expiredWindowTsByPool.values()) {
      for (const ts of winMap.values()) {
        if (ts > maxExpiredTs) maxExpiredTs = ts;
      }
    }

    if (queries && typeof queries === 'object') {
      let best = null;
      let bestKey = '';
      let bestTs = -1;
      let bestPruned = null;
      for (const [key, entry] of Object.entries(queries)) {
        if (!entry || typeof entry !== 'object') continue;
        const isKnownQuotaQuery = entry.endpointName
          ? entry.endpointName === 'getModelQuota'
          : key === 'all' || key.startsWith('getModelQuota(');
        if (!isKnownQuotaQuery || entry.status === 'rejected' || entry.status === 'uninitialized') continue;
        if (isEntryExcluded && isEntryExcluded(key, entry)) continue;
        if (!quotaCoverage(entry.data)) continue;
        // A refetch can keep old data while it is pending. Its start time
        // must never make the *previous* response look newly fulfilled.
        const ts = entry.fulfilledTimeStamp;
        if (!isValidQuotaTimestamp(ts, nowMs, ttlMs)) continue;
        const pruned = pruneExpiredQuotaData(entry.data, ts, nowMs, ttlMs);
        if ((entry.status || 'fulfilled') === 'fulfilled' && pruned.prunedWindows > 0) {
          for (const [pk, wins] of pruned.prunedWindowsByPool.entries()) {
            if (!expiredWindowTsByPool.has(pk)) expiredWindowTsByPool.set(pk, new Map());
            const winMap = expiredWindowTsByPool.get(pk);
            for (const w of wins) {
              const prevTs = winMap.get(w) || 0;
              if (ts > prevTs) winMap.set(w, ts);
              if (ts > maxExpiredTs) maxExpiredTs = ts;
            }
          }
        }
        if (!pruned.usable) continue;
        if (!best || ts > bestTs || (ts === bestTs && pruned.dualPools.length >= bestPruned.dualPools.length)) {
          best = entry;
          bestKey = key;
          bestPruned = pruned;
          bestTs = ts;
        }
      }
      if (best && bestPruned) {
        // Apply any explicit window expirations from concurrent/fresher fulfilled queries (expTs >= bestTs)
        // so an older still-valid query cannot mask a newer expired window.
        const fresherExpiredForBest = new Map();
        for (const [pk, winMap] of expiredWindowTsByPool.entries()) {
          for (const [w, expTs] of winMap.entries()) {
            if (expTs >= bestTs) {
              if (!fresherExpiredForBest.has(pk)) fresherExpiredForBest.set(pk, new Set());
              fresherExpiredForBest.get(pk).add(w);
            }
          }
        }

        let finalRaw = bestPruned.prunedWindows > 0 ? bestPruned.raw : best.data;
        let finalDualPools = bestPruned.dualPools;
        let finalActiveWindowSig = bestPruned.activeWindowSig;
        let finalPrunedWindows = bestPruned.prunedWindows;
        const finalPrunedByPool = new Map();
        for (const [pk, wins] of bestPruned.prunedWindowsByPool.entries()) {
          finalPrunedByPool.set(pk, new Set(wins));
        }
        let bestStillUsable = true;

        if (fresherExpiredForBest.size > 0) {
          for (const [pk, wins] of fresherExpiredForBest.entries()) {
            if (!finalPrunedByPool.has(pk)) finalPrunedByPool.set(pk, new Set());
            const target = finalPrunedByPool.get(pk);
            for (const w of wins) target.add(w);
          }
          const prunedAgainstFresher = pruneWindowsFromQuotaSnapshot(
            { groups: bestPruned.groups, dualPools: bestPruned.dualPools },
            fresherExpiredForBest,
          );
          if (prunedAgainstFresher.changed) {
            if (!prunedAgainstFresher.usable) {
              bestStillUsable = false;
            } else {
              finalRaw = prunedAgainstFresher.snapshot.raw;
              finalDualPools = prunedAgainstFresher.snapshot.dualPools;
              finalActiveWindowSig = prunedAgainstFresher.snapshot.activeWindowSig;
              finalPrunedWindows += 1;
            }
          }
        }

        if (bestStillUsable) {
          return {
            raw: finalRaw,
            sourceRawRef: best.data,
            requestId: typeof best.requestId === 'string' ? best.requestId : '',
            activeWindowSig: finalActiveWindowSig,
            prunedWindowsByPool: finalPrunedByPool,
            expiredWindowTsByPool,
            expiredHostUpdatedAt: maxExpiredTs,
            source: 'modelQuotaApi',
            updatedAt: bestTs,
            readFailed: false,
            cacheKey: bestKey,
            dualPools: finalDualPools,
            hadDualPools: bestPruned.hadDualPools,
            prunedWindows: finalPrunedWindows,
          };
        }
      }
    }

    const expiredMeta = expiredWindowTsByPool.size > 0
      ? {
          expiredWindowTsByPool,
          expiredHostUpdatedAt: maxExpiredTs,
        }
      : {};

    const userStatus = unwrapUserStatus(storeState);
    const modelConfigs = userStatus?.cascadeModelConfigData?.clientModelConfigs;
    const hasModelQuota =
      Array.isArray(modelConfigs) &&
      modelConfigs.some((m) => m && !m.disabled && typeof m.quotaInfo?.remainingFraction === 'number');
    if (hasModelQuota) {
      return {
        raw: null,
        sourceRawRef: null,
        requestId: '',
        activeWindowSig: '',
        source: 'userStatus',
        updatedAt: 0,
        readFailed: false,
        cacheKey: '',
        ...expiredMeta,
      };
    }

    return { raw: null, sourceRawRef: null, requestId: '', activeWindowSig: '', source: 'none', updatedAt: 0, readFailed: false, cacheKey: '', ...expiredMeta };
  }

  function getQuotaCooldownStatus(lastManualRefreshAt, nowMs = Date.now(), cooldownMs = QUOTA_MANUAL_REFRESH_COOLDOWN_MS) {
    const last = Number(lastManualRefreshAt || 0);
    const limit = Math.max(0, Number(cooldownMs) || 0);
    if (!(last > 0) || !(limit > 0)) {
      return { inCooldown: false, remainingMs: 0, remainingSec: 0 };
    }
    const elapsed = Math.max(0, Number(nowMs) - last);
    const remainingMs = Math.max(0, limit - elapsed);
    return {
      inCooldown: remainingMs > 0,
      remainingMs,
      remainingSec: remainingMs > 0 ? Math.ceil(remainingMs / 1000) : 0,
    };
  }

  function fmtCooldownWait(remainingSec, langOrZh) {
    const sec = Math.max(1, Math.ceil(Number(remainingSec) || 0));
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    const l = resolveLang(langOrZh);
    if (l === 'zh-CN') return m > 0 ? (s > 0 ? `${m}分${s}秒` : `${m}分钟`) : `${s}秒`;
    if (l === 'zh-TW') return m > 0 ? (s > 0 ? `${m}分${s}秒` : `${m}分鐘`) : `${s}秒`;
    if (l === 'yue') return m > 0 ? (s > 0 ? `${m}分${s}秒` : `${m}分鐘`) : `${s}秒`;
    if (l === 'ja') return m > 0 ? (s > 0 ? `${m}分${s}秒` : `${m}分`) : `${s}秒`;
    return m > 0 ? (s > 0 ? `${m}m ${s}s` : `${m}m`) : `${s}s`;
  }

  function normalizeQuotaData(quotaRes, userStatusOrState, storeCredits, langOrZh) {
    const lang = langOrZh === undefined ? 'zh-CN' : resolveLang(langOrZh);
    const userStatus = unwrapUserStatus(userStatusOrState);
    const rawGroups = quotaRes?.response?.groups || quotaRes?.groups || [];
    const groups = rawGroups.map((g) => {
      const name = String(g.displayName || g.name || '');
      const buckets = (g.buckets || []).map((b) => {
        const resetSeconds = Math.floor(tsSec(b.resetTime !== undefined ? b.resetTime : b.resetSeconds));
        const normalizedBucket = {
          id: String(b.bucketId || b.id || ''),
          name: String(b.displayName || b.name || ''),
          window: String(b.window || ''),
          disabled: Boolean(b.disabled),
          remainingPct: readBucketRemainingPct(b),
          resetSeconds,
          resetIn: resetSeconds > 0 ? fmtResetTime(resetSeconds, lang) : '',
          desc: String(b.description || ''),
        };
        if (typeof b.deltaPct === 'number' && Number.isFinite(b.deltaPct) && Math.abs(b.deltaPct) >= 0.1) {
          normalizedBucket.deltaPct = Math.round(b.deltaPct * 10) / 10;
        }
        return normalizedBucket;
      });
      const b5h = buckets.find((b) => b.window === '5h') || null;
      const bWeek = buckets.find((b) => b.window === 'weekly') || buckets[0] || null;
      const enabledPcts = buckets.filter((b) => !b.disabled && typeof b.remainingPct === 'number').map((b) => b.remainingPct);
      const anyPcts = buckets.filter((b) => typeof b.remainingPct === 'number').map((b) => b.remainingPct);
      const effectiveRemainingPct = enabledPcts.length
        ? Math.min(...enabledPcts)
        : anyPcts.length
        ? Math.min(...anyPcts)
        : 0;
      return {
        name,
        groupName: name,
        desc: String(g.description || ''),
        buckets,
        b5h,
        bWeek,
        effectiveRemainingPct,
      };
    });

    const modelConfigs = (userStatus?.cascadeModelConfigData?.clientModelConfigs || []).map((m) => ({
      label: String(m.label || ''),
      modelIdStr: String(m.modelId || ''),
      modelNum: Number(m.modelOrAlias?.choice?.value || 0),
      disabled: Boolean(m.disabled),
      remainingPct:
        m.quotaInfo && typeof m.quotaInfo.remainingFraction === 'number'
          ? Math.max(0, Math.min(100, Number(m.quotaInfo.remainingFraction) * 100))
          : null,
      resetSeconds: Math.floor(tsSec(m.quotaInfo?.resetTime)),
    }));

    if (groups.length === 0 && modelConfigs.length > 0) {
      const familyMap = new Map();
      for (const mc of modelConfigs) {
        if (mc.disabled || typeof mc.remainingPct !== 'number') continue;
        const family = normalizeQuotaFamilyName(mc.label) || mc.label;
        let entry = familyMap.get(family);
        if (!entry) {
          entry = {
            family,
            provider: classifyQuotaFallbackProvider(family, mc.modelIdStr),
            remainingPct: mc.remainingPct,
            pctKey: Math.round(mc.remainingPct * 100),
            resetSeconds: mc.resetSeconds,
            firstModelIdStr: mc.modelIdStr,
            modelIds: mc.modelIdStr ? [mc.modelIdStr] : [],
            modelNums: mc.modelNum ? [mc.modelNum] : [],
            modelLabels: mc.label ? [mc.label] : [],
          };
          familyMap.set(family, entry);
        } else {
          if (mc.modelIdStr && !entry.modelIds.includes(mc.modelIdStr)) entry.modelIds.push(mc.modelIdStr);
          if (mc.modelNum && !entry.modelNums.includes(mc.modelNum)) entry.modelNums.push(mc.modelNum);
          if (mc.label && !entry.modelLabels.includes(mc.label)) entry.modelLabels.push(mc.label);
        }
      }

      const fallbackPools = [];
      for (const entry of familyMap.values()) {
        const matchedPool =
          entry.provider !== ''
            ? fallbackPools.find(
                (pool) =>
                  pool.provider === entry.provider &&
                  pool.pctKey === entry.pctKey &&
                  ((entry.resetSeconds === 0 && pool.resetSeconds === 0) ||
                    (entry.resetSeconds > 0 &&
                      pool.resetSeconds > 0 &&
                      Math.abs(entry.resetSeconds - pool.resetSeconds) <= 5))
              )
            : null;
        if (!matchedPool) {
          fallbackPools.push({
            provider: entry.provider,
            remainingPct: entry.remainingPct,
            pctKey: entry.pctKey,
            resetSeconds: entry.resetSeconds,
            firstModelIdStr: entry.firstModelIdStr,
            memberFamilies: [entry.family],
            modelIds: [...entry.modelIds],
            modelNums: [...entry.modelNums],
            modelLabels: [...entry.modelLabels],
          });
        } else {
          if (!matchedPool.memberFamilies.includes(entry.family)) {
            matchedPool.memberFamilies.push(entry.family);
          }
          for (const id of entry.modelIds) {
            if (!matchedPool.modelIds.includes(id)) matchedPool.modelIds.push(id);
          }
          for (const num of entry.modelNums) {
            if (!matchedPool.modelNums.includes(num)) matchedPool.modelNums.push(num);
          }
          for (const lbl of entry.modelLabels) {
            if (!matchedPool.modelLabels.includes(lbl)) matchedPool.modelLabels.push(lbl);
          }
        }
      }

      const usedNames = new Set();
      for (const pool of fallbackPools) {
        const poolName = deriveFallbackPoolName(pool.provider, pool.memberFamilies, usedNames);
        usedNames.add(poolName);
        const fallbackBucket = {
          id: pool.firstModelIdStr || 'model',
          name: poolName,
          window: 'unknown',
          disabled: false,
          remainingPct: pool.remainingPct,
          resetSeconds: pool.resetSeconds,
          resetIn: pool.resetSeconds > 0 ? fmtResetTime(pool.resetSeconds, lang) : '',
          desc: '',
        };
        groups.push({
          name: poolName,
          groupName: poolName,
          desc: '',
          buckets: [fallbackBucket],
          b5h: null,
          bWeek: fallbackBucket,
          effectiveRemainingPct: pool.remainingPct,
          isPerModelFallback: true,
          memberFamilies: pool.memberFamilies,
          modelIds: pool.modelIds,
          modelNums: pool.modelNums,
          modelLabels: pool.modelLabels,
        });
      }
    }

    const tier = userStatus?.userTier || {};
    const planStatus = userStatus?.planStatus || {};
    const planInfo = planStatus.planInfo || {};
    const tierCredit = Array.isArray(tier.availableCredits) && tier.availableCredits[0] ? tier.availableCredits[0] : null;
    const availableCredits = Number(
      storeCredits?.availableCredits ?? tierCredit?.creditAmount ?? 0
    );
    const minimumCreditAmountForUsage = Number(
      storeCredits?.minimumCreditAmountForUsage ?? tierCredit?.minimumCreditAmountForUsage ?? 50
    );

    return {
      groups,
      modelConfigs,
      tierName: String(tier.name || planInfo.planName || ''),
      planName: String(planInfo.planName || ''),
      credits: {
        useAICredits: Boolean(storeCredits?.useAICredits),
        availableCredits,
        minimumCreditAmountForUsage,
        availablePromptCredits: Number(planStatus.availablePromptCredits || 0),
        availableFlowCredits: Number(planStatus.availableFlowCredits || 0),
        availableFlexCredits: Number(planStatus.availableFlexCredits || 0),
        monthlyPromptCredits: Number(planInfo.monthlyPromptCredits || 0),
        monthlyFlowCredits: Number(planInfo.monthlyFlowCredits || 0),
      },
    };
  }

  function getActiveQuotaInfo(quotaData, modelName, modelId) {
    const groups = quotaData?.groups || [];
    const modelConfigs = quotaData?.modelConfigs || [];
    const lower = String(modelName || '').trim().toLowerCase();
    const normTarget = normalizeQuotaFamilyName(modelName).toLowerCase();
    const modelIdStrLower = typeof modelId === 'string' ? modelId.trim().toLowerCase() : '';
    const modelIdNum = modelId != null && modelId !== '' && Number.isFinite(Number(modelId)) ? Number(modelId) : 0;

    let matchedModel = null;
    if (modelIdNum > 0 || modelIdStrLower) {
      matchedModel =
        modelConfigs.find(
          (m) =>
            (modelIdNum > 0 && m.modelNum && m.modelNum === modelIdNum) ||
            (modelIdStrLower && m.modelIdStr && m.modelIdStr.toLowerCase() === modelIdStrLower)
        ) || null;
    }
    if (!matchedModel && lower) {
      matchedModel =
        modelConfigs.find((m) => m.label.toLowerCase() === lower) ||
        (normTarget &&
          modelConfigs.find((m) => normalizeQuotaFamilyName(m.label).toLowerCase() === normTarget)) ||
        modelConfigs.find((m) => {
          const clean = normalizeQuotaFamilyName(m.label).toLowerCase().replace(/[()]/g, '').trim();
          return Boolean(clean && includesNormalizedModelToken(lower, clean));
        }) ||
        null;
    }

    let preferred = null;
    if (groups.length > 0) {
      // 1. Exact model identity or normalized family match first (critical for per-model fallback pools)
      if (modelIdNum > 0 || modelIdStrLower) {
        preferred =
          groups.find(
            (g) =>
              (modelIdNum > 0 && Array.isArray(g.modelNums) && g.modelNums.includes(modelIdNum)) ||
              (modelIdStrLower &&
                Array.isArray(g.modelIds) &&
                g.modelIds.some((id) => String(id || '').toLowerCase() === modelIdStrLower))
          ) || null;
      }
      if (!preferred && matchedModel) {
        preferred =
          groups.find(
            (g) =>
              (matchedModel.modelIdStr && Array.isArray(g.modelIds) && g.modelIds.includes(matchedModel.modelIdStr)) ||
              (matchedModel.modelNum > 0 && Array.isArray(g.modelNums) && g.modelNums.includes(matchedModel.modelNum)) ||
              (Array.isArray(g.modelLabels) &&
                g.modelLabels.some((lbl) => String(lbl || '').toLowerCase() === matchedModel.label.toLowerCase()))
          ) || null;
      }
      if (!preferred && (lower || normTarget)) {
        preferred =
          groups.find((g) => {
            const gn = String(g.name || '').trim().toLowerCase();
            if (gn && (gn === lower || (normTarget && normalizeQuotaFamilyName(g.name).toLowerCase() === normTarget))) {
              return true;
            }
            return (
              Array.isArray(g.memberFamilies) &&
              g.memberFamilies.some((f) => {
                const fl = String(f || '').trim().toLowerCase();
                return Boolean(fl && (fl === lower || (normTarget && normalizeQuotaFamilyName(f).toLowerCase() === normTarget)));
              })
            );
          }) || null;
      }

      // 2. Most specific group-name substring match (skip synthetic fallback pools to prevent unlisted model leakage)
      if (!preferred && (lower || normTarget)) {
        let bestLen = 0;
        for (const g of groups) {
          if (g.isPerModelFallback) continue;
          const gn = String(g.name || '').trim().toLowerCase();
          if (gn && (lower.includes(gn) || (normTarget && normTarget.includes(gn))) && gn.length > bestLen) {
            bestLen = gn.length;
            preferred = g;
          }
        }
      }

      // 3. Broad provider heuristics apply ONLY to real shared pools (never mismatch per-model fallback pools)
      const sharedGroups = groups.filter((g) => !g.isPerModelFallback);
      if (!preferred && sharedGroups.length > 0) {
        if (lower.includes('argon')) {
          preferred = sharedGroups.find((g) => /argon/i.test(g.name));
        } else if (/claude|gpt|sonnet|opus/i.test(lower)) {
          preferred = sharedGroups.find((g) => /claude|gpt|sonnet|opus/i.test(g.name));
        }
        if (!preferred) {
          preferred = sharedGroups.find((g) => /gemini/i.test(g.name) && !/argon/i.test(g.name)) || sharedGroups[0];
        }
      }

      // 4. Only fall back to first per-model pool when no model name/id was provided at all
      if (!preferred && !lower && !modelIdNum && !modelIdStrLower && !matchedModel) {
        preferred = groups[0];
      }
    }

    if (preferred && preferred.buckets.length > 0) {
      const isValidQuotaPct = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100;
      const b5h = preferred.buckets.find((b) => b.window === '5h') || null;
      const bWeek = preferred.buckets.find((b) => b.window === 'weekly') || preferred.buckets[0] || null;
      const numeric = preferred.buckets.filter((b) => isValidQuotaPct(b.remainingPct));
      const enabled = numeric.filter((b) => !b.disabled);
      const candidates = enabled.length ? enabled : numeric;
      const matchedPct = isValidQuotaPct(matchedModel?.remainingPct) ? matchedModel.remainingPct : null;
      const effectiveRemainingPct = candidates.length
        ? Math.min(...candidates.map((b) => b.remainingPct))
        : matchedPct;
      let effectiveResetSeconds = 0;
      if (Number.isFinite(effectiveRemainingPct)) {
        if (preferred.isPerModelFallback) {
          effectiveResetSeconds = bWeek?.resetSeconds || 0;
        } else if (!candidates.length) {
          effectiveResetSeconds = matchedModel?.resetSeconds || 0;
        } else {
          // A tied minimum only has a usable deadline if all its source buckets agree.
          const sources = candidates.filter((b) => b.remainingPct === effectiveRemainingPct);
          const reset = sources[0]?.resetSeconds || 0;
          if (sources.every((b) => (b.resetSeconds || 0) === reset)) effectiveResetSeconds = reset;
        }
      }

      return {
        groupName: preferred.name,
        isPerModelFallback: Boolean(preferred.isPerModelFallback),
        b5h,
        bWeek,
        buckets: preferred.buckets,
        effectiveRemainingPct,
        effectiveResetSeconds,
        modelQuotaPct: matchedModel?.remainingPct ?? null,
      };
    }

    if (matchedModel && typeof matchedModel.remainingPct === 'number') {
      return {
        groupName: matchedModel.label,
        isPerModelFallback: true,
        b5h: null,
        bWeek: {
          id: matchedModel.modelIdStr || 'model',
          name: matchedModel.label,
          window: 'unknown',
          disabled: matchedModel.disabled,
          remainingPct: matchedModel.remainingPct,
          resetSeconds: matchedModel.resetSeconds,
        },
        buckets: [],
        effectiveRemainingPct: matchedModel.remainingPct,
        effectiveResetSeconds: matchedModel.resetSeconds || 0,
        modelQuotaPct: matchedModel.remainingPct,
      };
    }

    return null;
  }

  function computeDualQuotaRings(quotaInfo, display = 'remaining') {
    const { b5h, bWeek, isPerModelFallback } = quotaInfo || {};
    function readBucket(bucket, window, healthyColor) {
      if (
        !bucket ||
        bucket.disabled ||
        bucket.window !== window ||
        typeof bucket.remainingPct !== 'number' ||
        !Number.isFinite(bucket.remainingPct) ||
        bucket.remainingPct < 0 ||
        bucket.remainingPct > 100
      ) return null;
      const remainingPct = bucket.remainingPct;
      const usedPct = 100 - remainingPct;
      const pct = display === 'used' ? usedPct : remainingPct;
      const level = remainingPct <= 10 ? 'danger' : remainingPct <= 30 ? 'warn' : 'ok';
      const color = level === 'danger' ? '#dc3c3d' : level === 'warn' ? '#fbb315' : healthyColor;
      const out = { window, remainingPct, usedPct, pct, pctRound: Math.round(pct), level, color,
        resetSeconds: bucket.resetSeconds || 0, resetIn: bucket.resetIn || '' };
      if (typeof bucket.deltaPct === 'number' && Number.isFinite(bucket.deltaPct) && Math.abs(bucket.deltaPct) >= 0.1) {
        out.deltaPct = Math.round(bucket.deltaPct * 10) / 10;
      }
      return out;
    }
    const inner = !isPerModelFallback ? readBucket(b5h, '5h', '#14b8a6') : null;
    // For a single-window pool the host normalizer may alias bWeek to buckets[0].
    const outer = !isPerModelFallback && bWeek !== b5h ? readBucket(bWeek, 'weekly', '#257de0') : null;
    return { isDual: Boolean(outer && inner), outer, inner };
  }

  // Resolve active quota percentage for explicit single-cycle selection ('5h' / 'weekly') or 'auto'.
  // Strictly requires computeDualQuotaRings(quotaInfo).isDual === true so single-window, aliased,
  // disabled, unknown-window, or per-model fallback pools always stay neutral (Issue #17).
  function resolveQuotaCycle(quotaInfo, cycleMode = 'auto', display = 'remaining') {
    if (!quotaInfo) return { pct: null, bucket: null, mode: 'auto', cycleApplied: null };
    const mode = cycleMode === '5h' || cycleMode === 'weekly' ? cycleMode : 'auto';
    const dual = computeDualQuotaRings(quotaInfo, display);
    if (dual.isDual) {
      if (mode === '5h') {
        return { pct: dual.inner.remainingPct, bucket: dual.inner, mode, cycleApplied: '5h' };
      }
      if (mode === 'weekly') {
        return { pct: dual.outer.remainingPct, bucket: dual.outer, mode, cycleApplied: 'weekly' };
      }
    }
    const fallbackPct =
      typeof quotaInfo.effectiveRemainingPct === 'number' &&
      Number.isFinite(quotaInfo.effectiveRemainingPct) &&
      quotaInfo.effectiveRemainingPct >= 0 &&
      quotaInfo.effectiveRemainingPct <= 100
        ? quotaInfo.effectiveRemainingPct
        : null;
    return { pct: fallbackPct, bucket: null, mode: 'auto', cycleApplied: null };
  }

  // 3-tier estimated Prompt Cache freshness hint for ~5-minute windows (<3m hot, 3-5m warn, >=5m cold).
  // Adapted from WhiteBr1ck/agy-powertools (Copyright (c) 2026 WhiteBr1ck and contributors, MIT License).
  function computeCacheTtlInfo(lastStepEpochMs, prefs = null, nowMs = Date.now()) {
    const ts = Number(lastStepEpochMs);
    const warnMin = Number(prefs?.cacheWarnMin) > 0 ? Number(prefs.cacheWarnMin) : 3;
    const coldMin = Math.max(warnMin + 1, Number(prefs?.cacheColdMin) > 0 ? Number(prefs.cacheColdMin) : 5);
    if (!Number.isFinite(ts) || ts <= 0) {
      return { level: 'none', elapsedMs: 0, warnMin, coldMin };
    }
    const now = Number.isFinite(Number(nowMs)) && Number(nowMs) > 0 ? Number(nowMs) : Date.now();
    const elapsedMs = Math.max(0, now - ts);
    if (elapsedMs >= coldMin * 60000) return { level: 'cold', elapsedMs, warnMin, coldMin };
    if (elapsedMs >= warnMin * 60000) return { level: 'warn', elapsedMs, warnMin, coldMin };
    return { level: 'hot', elapsedMs, warnMin, coldMin };
  }

  // Compute capacity telemetry for the bottom-right circular ring (.ag-cs-context-ring) and shared HUDs.
  // Supports 4 ringMode values: 'context' (remaining), 'context-used', 'quota' (remaining), 'quota-used'.
  // Shared telemetry (dualQuota, quotaRemainingPct, pct, color) is never mutated by quotaCycleMode;
  // footer-only single-cycle overrides are exposed separately via footerQuotaCycle.
  function computeRingTelemetry({
    activeInfo = null,
    quotaInfo = null,
    draftTokens = 0,
    ringMode = 'context',
    quotaCycleMode = 'auto',
    knownLimits = null,
  } = {}) {
    const maxTokens =
      Number(activeInfo?.maxContextTokens || 0) ||
      Number(knownLimits?.maxContextTokens || 0) ||
      256000;
    const baseUsed = Number(activeInfo?.contextUsed || 0);
    const draft = Math.max(0, Number(draftTokens) || 0);
    const usedTokens = baseUsed + draft;
    const remainingTokens = Math.max(0, maxTokens - usedTokens);
    const contextUsedPct = maxTokens > 0 ? Math.max(0, Math.min(100, (usedTokens / maxTokens) * 100)) : 0;
    const contextRemainingPct =
      maxTokens > 0 ? Math.max(0, Math.min(100, (remainingTokens / maxTokens) * 100)) : 100;

    const quotaRemainingPct =
      typeof quotaInfo?.effectiveRemainingPct === 'number' &&
      Number.isFinite(quotaInfo.effectiveRemainingPct) &&
      quotaInfo.effectiveRemainingPct >= 0 &&
      quotaInfo.effectiveRemainingPct <= 100
        ? quotaInfo.effectiveRemainingPct
        : null;
    const quotaUsedPct =
      quotaRemainingPct !== null ? Math.max(0, Math.min(100, 100 - quotaRemainingPct)) : null;

    const wantQuota = ringMode === 'quota' || ringMode === 'quota-used';
    const wantUsed = ringMode === 'context-used' || ringMode === 'quota-used';
    const mode = wantQuota && quotaRemainingPct !== null ? 'quota' : 'context';
    const display = wantUsed ? 'used' : 'remaining';
    const activeRemainingPct = mode === 'quota' ? quotaRemainingPct : contextRemainingPct;
    const activeUsedPct = mode === 'quota' ? quotaUsedPct : contextUsedPct;
    const pct = wantUsed ? activeUsedPct : activeRemainingPct;
    // Severity & color always reflect remaining headroom regardless of remaining/used display mode.
    const level = activeRemainingPct <= 10 ? 'danger' : activeRemainingPct <= 30 ? 'warn' : 'ok';

    const pctRound = Math.round(pct);
    const color = level === 'danger' ? '#dc3c3d' : level === 'warn' ? '#fbb315' : '#257de0';
    const dualQuota = computeDualQuotaRings(quotaInfo, display);

    const cycle = mode === 'quota'
      ? resolveQuotaCycle(quotaInfo, quotaCycleMode, display)
      : { pct: null, bucket: null, mode: 'auto', cycleApplied: null };
    const cycleBucket = cycle.cycleApplied === '5h'
      ? dualQuota.inner
      : cycle.cycleApplied === 'weekly'
      ? dualQuota.outer
      : null;
    const footerQuotaCycle = cycle.cycleApplied && cycleBucket
      ? {
          applied: cycle.cycleApplied,
          bucket: cycleBucket,
          remainingPct: cycleBucket.remainingPct,
          usedPct: cycleBucket.usedPct,
          pct: cycleBucket.pct,
          pctRound: cycleBucket.pctRound,
          level: cycleBucket.level,
          color: cycleBucket.level === 'danger' ? '#dc3c3d' : cycleBucket.level === 'warn' ? '#fbb315' : '#257de0',
        }
      : null;

    return {
      mode,
      display,
      pct,
      remainingPct: activeRemainingPct,
      usedPct: activeUsedPct,
      pctRound,
      level,
      color,
      usedTokens,
      remainingTokens,
      maxTokens,
      draftTokens: draft,
      contextUsedPct,
      contextRemainingPct,
      quotaRemainingPct,
      quotaUsedPct,
      quotaCycleApplied: footerQuotaCycle ? footerQuotaCycle.applied : null,
      footerQuotaCycle,
      dualQuota,
    };
  }

  function buildTelemetryReport(data, draftEst, quotaData, activeQuota, langOrZh) {
    if (!data) return '{}';
    const l = langOrZh === undefined ? 'en' : resolveLang(langOrZh);
    const maxTok = data.maxContextTokens || 256000;
    const remTok = Math.max(0, maxTok - (data.contextUsed || 0));
    const remPct = maxTok > 0 ? (remTok / maxTok) * 100 : 100;
    function quotaSummary(hourLabel, weekLabel, remainingLabel) {
      const { inner, outer } = computeDualQuotaRings(activeQuota);
      return [inner && `${hourLabel} ${fmtPct(inner.remainingPct, 1)}`, outer && `${weekLabel} ${fmtPct(outer.remainingPct, 1)}`]
        .filter(Boolean).join(' | ') || `${remainingLabel} ${fmtPct(activeQuota.effectiveRemainingPct, 1)}`;
    }
    if (l === 'en') {
      const speedLine =
        data.displaySpeed || data.avgSpeed
          ? `- Generation Speed: ${data.isLiveSpeed ? 'Live ~' : 'Latest '}${data.displaySpeed || 0} tok/s | Session Avg ${data.avgSpeed || 0} tok/s | Peak ${data.sustainedPeakSpeed || 0} tok/s | Avg TTFT ${fmtSec(data.avgTtft || 0)}`
          : null;
      const quotaLine =
        activeQuota && activeQuota.effectiveRemainingPct != null
          ? `- Model Quota (${activeQuota.groupName}): ${quotaSummary('5h', 'Weekly', 'Remaining')}`
          : null;
      const lines = [
        `# Claude Studio Token HUD Report`,
        `- Conversation ID: ${data.cascadeId || 'N/A'}`,
        `- Model: ${data.lastCall?.modelDisplayName || 'N/A'}${data.lastCall?.responseModel ? ` (${data.lastCall.responseModel})` : ''}`,
        `- Context Remaining: ${fmtInt(remTok)} / ${fmtInt(maxTok)} tokens (${fmtPct(remPct)} free, ${fmtPct(data.contextPct)} used)`,
        `- Context Breakdown: System ${fmtInt(data.sysTokens)} | Tools ${fmtInt(data.toolsTokens)} (${(data.toolsChildren || []).length}) | Chat ${fmtInt(data.chatMsgTokens ?? data.msgTokens)} | Tool Results ${fmtInt(data.toolResultsTokens || 0)} (${data.totalSteps} steps)`,
        `- Session Totals (${data.totalCalls} calls): Input ${fmtInt(data.sumInput)} | Cache Read ${fmtInt(data.sumCacheRead)} (${fmtPct(data.overallCacheHitPct)} hit) | Output ${fmtInt(data.sumOutput)} (Thinking ${fmtInt(data.sumThinking)}, Response ${fmtInt(data.sumResponse)})`,
        ...(data.subagentCount > 0
          ? [`- Subagents: ${data.subagentCount} spawned (${data.subagentCalls} calls, ${fmtInt(data.subagentTokens)} total tokens)`]
          : []),
        ...(speedLine ? [speedLine] : []),
        ...(quotaLine ? [quotaLine] : []),
        ...(quotaData?.tierName ? [`- Plan / Credits: ${quotaData.tierName} (AI Credits: ${fmtInt(quotaData.credits?.availableCredits || 0)})`] : []),
        `- Live Draft: ~${fmtInt(draftEst?.tokens || 0)} tokens (${fmtInt(draftEst?.chars || 0)} chars)`,
      ];
      return lines.join('\n');
    }
    const labels = pickByLang(
      {
        'zh-CN': { title: '# Claude Studio Token 监控报告', cid: '对话 ID', model: '模型', rem: '上下文剩余', free: '可用', used: '已用', brk: '上下文构成', sys: '系统', tools: '工具', chat: '对话', tr: '工具结果', steps: '步', tot: '会话累计', calls: '次调用', inp: '输入', cr: '缓存读取', hit: '命中率', out: '输出', thk: '思考', rsp: '回复', sub: '子智能体', subSpawn: '个', spd: '生成速度', live: '实时 ~', latest: '最新 ', avg: '均值', peak: '峰值', ttft: '首字均值 TTFT', quota: '模型配额', q5h: '5小时', qwk: '本周', qrem: '剩余', plan: '套餐 / 额度', cred: 'AI 额度', draft: '实时草稿', chars: '字符' },
        'zh-TW': { title: '# Claude Studio Token 監控報告', cid: '對話 ID', model: '模型', rem: '上下文剩餘', free: '可用', used: '已用', brk: '上下文構成', sys: '系統', tools: '工具', chat: '對話', tr: '工具結果', steps: '步', tot: '工作階段累計', calls: '次呼叫', inp: '輸入', cr: '快取讀取', hit: '命中率', out: '輸出', thk: '思考', rsp: '回覆', sub: '子代理', subSpawn: '個', spd: '生成速度', live: '即時 ~', latest: '最新 ', avg: '平均', peak: '峰值', ttft: '首字平均 TTFT', quota: '模型配額', q5h: '5小時', qwk: '本週', qrem: '剩餘', plan: '方案 / 點數', cred: 'AI 點數', draft: '即時草稿', chars: '字元' },
        yue: { title: '# Claude Studio Token 監控報告', cid: '對話 ID', model: '模型', rem: '剩低上下文', free: '可用', used: '用咗', brk: '上下文組成', sys: '系統', tools: '工具', chat: '對話', tr: '工具結果', steps: '步', tot: '對話累計', calls: '次呼叫', inp: '輸入', cr: '快取讀取', hit: '命中率', out: '輸出', thk: '思考', rsp: '回覆', sub: '子代理', subSpawn: '個', spd: '生成速度', live: '即時 ~', latest: '最新 ', avg: '平均', peak: '峰值', ttft: '首字平均 TTFT', quota: '模型配額', q5h: '5個鐘', qwk: '今個禮拜', qrem: '剩低', plan: '方案 / 額度', cred: 'AI 額度', draft: '即時草稿', chars: '字' },
        ja: { title: '# Claude Studio Token レポート', cid: '会話 ID', model: 'モデル', rem: '残りコンテキスト', free: '空き', used: '使用', brk: 'コンテキスト内訳', sys: 'システム', tools: 'ツール', chat: '会話', tr: 'ツール結果', steps: 'ステップ', tot: 'セッション合計', calls: '回呼出', inp: '入力', cr: 'キャッシュ読込', hit: '命中率', out: '出力', thk: '思考', rsp: '応答', sub: 'サブエージェント', subSpawn: '件', spd: '生成速度', live: '現在 ~', latest: '直近 ', avg: '平均', peak: '最大', ttft: '平均 TTFT', quota: 'モデルクォータ', q5h: '5時間', qwk: '週間', qrem: '残り', plan: 'プラン / クレジット', cred: 'AI クレジット', draft: '入力中下書き', chars: '文字' },
      },
      l,
    );
    const speedLine =
      data.displaySpeed || data.avgSpeed
        ? `- ${labels.spd}: ${data.isLiveSpeed ? labels.live : labels.latest}${data.displaySpeed || 0} tok/s | ${labels.avg} ${data.avgSpeed || 0} tok/s | ${labels.peak} ${data.sustainedPeakSpeed || 0} tok/s | ${labels.ttft} ${fmtSec(data.avgTtft || 0)}`
        : null;
    const quotaLine =
      activeQuota && activeQuota.effectiveRemainingPct != null
        ? `- ${labels.quota} (${activeQuota.groupName}): ${quotaSummary(labels.q5h, labels.qwk, labels.qrem)}`
        : null;
    const lines = [
      labels.title,
      `- ${labels.cid}: ${data.cascadeId || 'N/A'}`,
      `- ${labels.model}: ${data.lastCall?.modelDisplayName || 'N/A'}${data.lastCall?.responseModel ? ` (${data.lastCall.responseModel})` : ''}`,
      `- ${labels.rem}: ${fmtInt(remTok)} / ${fmtInt(maxTok)} tokens (${fmtPct(remPct)} ${labels.free}, ${fmtPct(data.contextPct)} ${labels.used})`,
      `- ${labels.brk}: ${labels.sys} ${fmtInt(data.sysTokens)} | ${labels.tools} ${fmtInt(data.toolsTokens)} (${(data.toolsChildren || []).length}) | ${labels.chat} ${fmtInt(data.chatMsgTokens ?? data.msgTokens)} | ${labels.tr} ${fmtInt(data.toolResultsTokens || 0)} (${data.totalSteps} ${labels.steps})`,
      `- ${labels.tot} (${data.totalCalls} ${labels.calls}): ${labels.inp} ${fmtInt(data.sumInput)} | ${labels.cr} ${fmtInt(data.sumCacheRead)} (${fmtPct(data.overallCacheHitPct)} ${labels.hit}) | ${labels.out} ${fmtInt(data.sumOutput)} (${labels.thk} ${fmtInt(data.sumThinking)}, ${labels.rsp} ${fmtInt(data.sumResponse)})`,
      ...(data.subagentCount > 0
        ? [`- ${labels.sub}: ${data.subagentCount}${labels.subSpawn} (${data.subagentCalls} ${labels.calls}, ${fmtInt(data.subagentTokens)} tokens)`]
        : []),
      ...(speedLine ? [speedLine] : []),
      ...(quotaLine ? [quotaLine] : []),
      ...(quotaData?.tierName ? [`- ${labels.plan}: ${quotaData.tierName} (${labels.cred}: ${fmtInt(quotaData.credits?.availableCredits || 0)})`] : []),
      `- ${labels.draft}: ~${fmtInt(draftEst?.tokens || 0)} tokens (${fmtInt(draftEst?.chars || 0)} ${labels.chars})`,
    ];
    return lines.join('\n');
  }

  return {
    isChatContextMessageKind,
    HOME_HEAT_WEEKS,
    HOME_HEAT_RAMP,
    HOME_HEAT_STEPS,
    HOME_CHART_DAYS,
    HOME_MODEL_ROWS,
    HOME_RANGES,
    HOME_BOOKS,
    resolveLang,
    homeRangeLabel,
    homeBookTitle,
    homeDayKey,
    homeRangeStart,
    formatHomeCount,
    formatCompactTokens,
    formatHomeHour,
    homeShortDateFormat,
    homeShortDate,
    isSubagentSummary,
    hasHistoricalUsageRecord,
    isCloudUsageRecord,
    compareUsageRecordFreshness,
    isUsageRecordFresher,
    getForkParentId,
    getForkInheritedCoverage,
    getLaggingForkParentDeficits,
    findLaggingForkParents,
    normalizeAgentStateToTrajectory,
    analyzeTrajectoryForUsage,
    homeHeatGrid,
    aggregateUsageRollup,
    axisMax,
    homeChartTicks,
    createHomeModelColours,
    durSec,
    tsSec,
    fmtK,
    fmtInt,
    fmtPct,
    fmtSec,
    fmtResetTime,
    fmtCompactResetTime,
    estimateTextTokens,
    isUserTurnBoundary,
    extractUserPromptText,
    analyzeActiveConversation,
    attachSubagentSummaries,
    QUOTA_MANUAL_REFRESH_COOLDOWN_MS,
    QUOTA_SNAPSHOT_TTL_MS,
    QUOTA_SNAPSHOT_STORAGE_KEY,
    QUOTA_SNAPSHOT_MAX_ACCOUNTS,
    QUOTA_SNAPSHOT_MAX_FUTURE_SKEW_MS,
    unwrapUserStatus,
    hashQuotaPrincipal,
    resolveQuotaAccountKey,
    normalizeQuotaPoolKey,
    resolveQuotaPoolKey,
    resolveSafePoolDisplayName,
    isValidQuotaTimestamp,
    isQuotaBucketExpired,
    pruneExpiredQuotaData,
    sanitizeQuotaSnapshotFromRaw,
    mergeQuotaSnapshots,
    pruneWindowsFromQuotaSnapshot,
    pruneExpiredWindowTombstones,
    mergeExpiredWindowTombstones,
    parseQuotaSnapshotEnvelope,
    loadPersistedQuotaSnapshot,
    savePersistedQuotaSnapshot,
    fmtQuotaAge,
    fmtQuotaDelta,
    extractHostQuotaCache,
    getQuotaCooldownStatus,
    fmtCooldownWait,
    normalizeQuotaData,
    getActiveQuotaInfo,
    computeDualQuotaRings,
    resolveQuotaCycle,
    computeCacheTtlInfo,
    computeRingTelemetry,
    buildTelemetryReport,
  };
});
