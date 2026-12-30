'use strict';

const fs = require('node:fs');
const path = require('node:path');

/**
 * Dual Football Chinese Translation Engine
 * - `hkjc`: Hong Kong Jockey Club (香港馬會足智彩) official Cantonese naming
 * - `outer`: Mainstream Outer-Market / Asian Bookmaker (外圍盤／球探) naming
 * - Persistent auto-translation cache (`data/translation_cache.json`) for any unseen global league/team
 */

const COUNTRY_ZH = {
  england: { hkjc: '英格蘭', outer: '英格蘭' },
  scotland: { hkjc: '蘇格蘭', outer: '蘇格蘭' },
  'northern-ireland': { hkjc: '北愛爾蘭', outer: '北愛爾蘭' },
  'northern ireland': { hkjc: '北愛爾蘭', outer: '北愛爾蘭' },
  wales: { hkjc: '威爾斯', outer: '威爾士' },
  ireland: { hkjc: '愛爾蘭', outer: '愛爾蘭' },
  spain: { hkjc: '西班牙', outer: '西班牙' },
  italy: { hkjc: '意大利', outer: '意大利' },
  germany: { hkjc: '德國', outer: '德國' },
  france: { hkjc: '法國', outer: '法國' },
  netherlands: { hkjc: '荷蘭', outer: '荷蘭' },
  portugal: { hkjc: '葡萄牙', outer: '葡萄牙' },
  belgium: { hkjc: '比利時', outer: '比利時' },
  switzerland: { hkjc: '瑞士', outer: '瑞士' },
  austria: { hkjc: '奧地利', outer: '奧地利' },
  turkey: { hkjc: '土耳其', outer: '土耳其' },
  greece: { hkjc: '希臘', outer: '希臘' },
  malaysia: { hkjc: '馬來西亞', outer: '馬來西亞' },
  'saudi-arabia': { hkjc: '沙地', outer: '沙特' },
  'saudi arabia': { hkjc: '沙地', outer: '沙特' },
  'united-arab-emirates': { hkjc: '阿聯酋', outer: '阿聯酋' },
  'united arab emirates': { hkjc: '阿聯酋', outer: '阿聯酋' },
  uae: { hkjc: '阿聯酋', outer: '阿聯酋' },
  oman: { hkjc: '阿曼', outer: '阿曼' },
  egypt: { hkjc: '埃及', outer: '埃及' },
  iraq: { hkjc: '伊拉克', outer: '伊拉克' },
  israel: { hkjc: '以色列', outer: '以色列' },
  jordan: { hkjc: '約旦', outer: '約旦' },
  algeria: { hkjc: '阿爾及利亞', outer: '阿爾及利亞' },
  morocco: { hkjc: '摩洛哥', outer: '摩洛哥' },
  tunisia: { hkjc: '突尼西亞', outer: '突尼斯' },
  tanzania: { hkjc: '坦桑尼亞', outer: '坦桑尼亞' },
  zambia: { hkjc: '贊比亞', outer: '贊比亞' },
  'south-africa': { hkjc: '南非', outer: '南非' },
  'south africa': { hkjc: '南非', outer: '南非' },
  australia: { hkjc: '澳洲', outer: '澳洲' },
  japan: { hkjc: '日本', outer: '日本' },
  'south-korea': { hkjc: '南韓', outer: '韓國' },
  'south korea': { hkjc: '南韓', outer: '韓國' },
  china: { hkjc: '中國', outer: '中國' },
  thailand: { hkjc: '泰國', outer: '泰國' },
  indonesia: { hkjc: '印尼', outer: '印尼' },
  vietnam: { hkjc: '越南', outer: '越南' },
  india: { hkjc: '印度', outer: '印度' },
  qatar: { hkjc: '卡塔爾', outer: '卡塔爾' },
  kuwait: { hkjc: '科威特', outer: '科威特' },
  bahrain: { hkjc: '巴林', outer: '巴林' },
  brazil: { hkjc: '巴西', outer: '巴西' },
  argentina: { hkjc: '阿根廷', outer: '阿根廷' },
  mexico: { hkjc: '墨西哥', outer: '墨西哥' },
  usa: { hkjc: '美國', outer: '美國' },
  colombia: { hkjc: '哥倫比亞', outer: '哥倫比亞' },
  chile: { hkjc: '智利', outer: '智利' },
  uruguay: { hkjc: '烏拉圭', outer: '烏拉圭' },
  poland: { hkjc: '波蘭', outer: '波蘭' },
  denmark: { hkjc: '丹麥', outer: '丹麥' },
  sweden: { hkjc: '瑞典', outer: '瑞典' },
  norway: { hkjc: '挪威', outer: '挪威' },
  czech: { hkjc: '捷克', outer: '捷克' },
  'czech-republic': { hkjc: '捷克', outer: '捷克' },
  croatia: { hkjc: '克羅地亞', outer: '克羅地亞' },
  serbia: { hkjc: '塞爾維亞', outer: '塞爾維亞' },
  romania: { hkjc: '羅馬尼亞', outer: '羅馬尼亞' },
  bulgaria: { hkjc: '保加利亞', outer: '保加利亞' },
  hungary: { hkjc: '匈牙利', outer: '匈牙利' },
  cyprus: { hkjc: '塞浦路斯', outer: '塞浦路斯' },
};

const LEAGUE_DUAL = {
  'premier league': { hkjc: '英超', outer: '英超' },
  'english premier league': { hkjc: '英超', outer: '英超' },
  'championship': { hkjc: '英冠', outer: '英冠' },
  'league one': { hkjc: '英甲', outer: '英甲' },
  'league two': { hkjc: '英乙', outer: '英乙' },
  'national league': { hkjc: '英議聯', outer: '英議聯' },
  'fa cup': { hkjc: '英足盃', outer: '英足總盃' },
  'efl cup': { hkjc: '英聯盃', outer: '英聯賽盃' },
  'league cup': { hkjc: '英聯盃', outer: '英聯賽盃' },
  'scottish premiership': { hkjc: '蘇超', outer: '蘇超' },
  'scottish championship': { hkjc: '蘇冠', outer: '蘇冠' },
  'northern ireland premiership': { hkjc: '北愛超', outer: '北愛超' },
  'nifl premiership': { hkjc: '北愛超', outer: '北愛超' },
  'la liga': { hkjc: '西甲', outer: '西甲' },
  'primera division': { hkjc: '西甲', outer: '西甲' },
  'segunda division': { hkjc: '西乙', outer: '西乙' },
  'copa del rey': { hkjc: '西盃', outer: '西班牙盃' },
  'serie a': { hkjc: '意甲', outer: '意甲' },
  'serie b': { hkjc: '意乙', outer: '意乙' },
  'coppa italia': { hkjc: '意盃', outer: '意大利盃' },
  'bundesliga': { hkjc: '德甲', outer: '德甲' },
  '2. bundesliga': { hkjc: '德乙', outer: '德乙' },
  'dfb pokal': { hkjc: '德盃', outer: '德國盃' },
  'ligue 1': { hkjc: '法甲', outer: '法甲' },
  'ligue 2': { hkjc: '法乙', outer: '法乙' },
  'coupe de france': { hkjc: '法盃', outer: '法國盃' },
  'uefa champions league': { hkjc: '歐聯', outer: '歐冠' },
  'champions league': { hkjc: '歐聯', outer: '歐冠' },
  'uefa europa league': { hkjc: '歐霸', outer: '歐聯盃' },
  'europa league': { hkjc: '歐霸', outer: '歐聯盃' },
  'uefa europa conference league': { hkjc: '歐協聯', outer: '歐會盃' },
  'eredivisie': { hkjc: '荷甲', outer: '荷甲' },
  'eerste divisie': { hkjc: '荷乙', outer: '荷乙' },
  'primeira liga': { hkjc: '葡超', outer: '葡超' },
  'liga portugal': { hkjc: '葡超', outer: '葡超' },
  'jupiler pro league': { hkjc: '比甲', outer: '比甲' },
  'super lig': { hkjc: '土超', outer: '土超' },
  'süper lig': { hkjc: '土超', outer: '土超' },
  'a-league': { hkjc: '澳職', outer: '澳超' },
  'a-league men': { hkjc: '澳職', outer: '澳超' },
  'a-league women': { hkjc: '澳女職', outer: '澳女聯' },
  'j1 league': { hkjc: '日職', outer: '日職聯' },
  'j2 league': { hkjc: '日乙', outer: '日乙' },
  'k league 1': { hkjc: '韓職', outer: '韓K聯' },
  'saudi pro league': { hkjc: '沙地聯', outer: '沙特聯' },
  'uae pro league': { hkjc: '阿聯酋超', outer: '阿聯酋超' },
  'thai league 1': { hkjc: '泰超', outer: '泰超' },
  'afc champions league': { hkjc: '亞冠精英', outer: '亞冠聯' },
  'major league soccer': { hkjc: '美職', outer: '美職聯' },
  'mls': { hkjc: '美職', outer: '美職聯' },
  'liga mx': { hkjc: '墨超', outer: '墨超' },
  'brasileirao': { hkjc: '巴甲', outer: '巴甲' },
  'liga profesional argentina': { hkjc: '阿甲', outer: '阿甲' },
  'super league 1': { hkjc: '希超', outer: '希超' },
  'botola pro': { hkjc: '摩洛哥超', outer: '摩洛哥超' },
  'premier league egypt': { hkjc: '埃及超', outer: '埃及超' },
  'egyptian premier league': { hkjc: '埃及超', outer: '埃及超' },
  'africa cup of nations': { hkjc: '非國盃', outer: '非洲盃' },
  "ligat ha'al": { hkjc: '以超', outer: '以超' },
  'iraqi league': { hkjc: '伊拉超', outer: '伊拉超' },
  'ligi kuu bara': { hkjc: '坦桑超', outer: '坦桑超' },
  'professional league': { hkjc: '阿曼超', outer: '阿曼超' },
  'pro league': { hkjc: '沙地聯', outer: '沙特聯' },
  'division 1': { hkjc: '甲組聯賽', outer: '甲級聯賽' },
  'second league': { hkjc: '乙組聯賽', outer: '乙級聯賽' },
  'premiership': { hkjc: '超級聯賽', outer: '超級聯賽' },
  'super league': { hkjc: '超級聯賽', outer: '超級聯賽' },
  'league': { hkjc: '聯賽', outer: '聯賽' },
};

const LEAGUE_BY_ID_DUAL = {
  39: { hkjc: '英超', outer: '英超' },
  40: { hkjc: '英冠', outer: '英冠' },
  41: { hkjc: '英甲', outer: '英甲' },
  42: { hkjc: '英乙', outer: '英乙' },
  43: { hkjc: '英議聯', outer: '英議聯' },
  45: { hkjc: '英足盃', outer: '英足總盃' },
  48: { hkjc: '英聯盃', outer: '英聯賽盃' },
  179: { hkjc: '蘇超', outer: '蘇超' },
  180: { hkjc: '蘇冠', outer: '蘇冠' },
  408: { hkjc: '北愛超', outer: '北愛超' },
  409: { hkjc: '北愛冠', outer: '北愛冠' },
  140: { hkjc: '西甲', outer: '西甲' },
  141: { hkjc: '西乙', outer: '西乙' },
  135: { hkjc: '意甲', outer: '意甲' },
  136: { hkjc: '意乙', outer: '意乙' },
  78: { hkjc: '德甲', outer: '德甲' },
  79: { hkjc: '德乙', outer: '德乙' },
  61: { hkjc: '法甲', outer: '法甲' },
  62: { hkjc: '法乙', outer: '法乙' },
  2: { hkjc: '歐聯', outer: '歐冠' },
  3: { hkjc: '歐霸', outer: '歐聯盃' },
  848: { hkjc: '歐協聯', outer: '歐會盃' },
  88: { hkjc: '荷甲', outer: '荷甲' },
  94: { hkjc: '葡超', outer: '葡超' },
  144: { hkjc: '比甲', outer: '比甲' },
  203: { hkjc: '土超', outer: '土超' },
  207: { hkjc: '瑞士超', outer: '瑞士超' },
  197: { hkjc: '希超', outer: '希超' },
  188: { hkjc: '澳職', outer: '澳超' },
  98: { hkjc: '日職', outer: '日職聯' },
  292: { hkjc: '韓職', outer: '韓K聯' },
  169: { hkjc: '中超', outer: '中超' },
  278: { hkjc: '馬超', outer: '馬超' },
  307: { hkjc: '沙地聯', outer: '沙特聯' },
  308: { hkjc: '沙地甲', outer: '沙特甲' },
  309: { hkjc: '沙地乙', outer: '沙特乙' },
  301: { hkjc: '阿聯酋超', outer: '阿聯酋超' },
  302: { hkjc: '阿聯酋甲', outer: '阿聯酋甲' },
  406: { hkjc: '阿曼超', outer: '阿曼超' },
  296: { hkjc: '泰超', outer: '泰超' },
  233: { hkjc: '埃及超', outer: '埃及超' },
  234: { hkjc: '埃及甲', outer: '埃及甲' },
  383: { hkjc: '以超', outer: '以超' },
  382: { hkjc: '以甲', outer: '以甲' },
  542: { hkjc: '伊拉超', outer: '伊拉超' },
  567: { hkjc: '坦桑超', outer: '坦桑超' },
  387: { hkjc: '約旦超', outer: '約旦超' },
  186: { hkjc: '阿爾甲', outer: '阿爾甲' },
  187: { hkjc: '阿爾乙', outer: '阿爾乙' },
  400: { hkjc: '贊比亞超', outer: '贊比亞超' },
  253: { hkjc: '美職', outer: '美職聯' },
  71: { hkjc: '巴甲', outer: '巴甲' },
  128: { hkjc: '阿甲', outer: '阿甲' },
  262: { hkjc: '墨超', outer: '墨超' },
  6: { hkjc: '非國盃', outer: '非洲盃' },
};

const TEAM_DUAL = {
  // England — Premier League & Championship & League 1/2
  'arsenal': { hkjc: '阿仙奴', outer: '阿森納' },
  'aston villa': { hkjc: '阿士東維拉', outer: '阿斯頓維拉' },
  'bournemouth': { hkjc: '般尼茅夫', outer: '伯恩茅斯' },
  'afc bournemouth': { hkjc: '般尼茅夫', outer: '伯恩茅斯' },
  'brentford': { hkjc: '賓福特', outer: '布倫特福德' },
  'brighton': { hkjc: '白禮頓', outer: '布萊頓' },
  'brighton & hove albion': { hkjc: '白禮頓', outer: '布萊頓' },
  'chelsea': { hkjc: '車路士', outer: '切爾西' },
  'crystal palace': { hkjc: '水晶宮', outer: '水晶宮' },
  'everton': { hkjc: '愛華頓', outer: '埃弗頓' },
  'fulham': { hkjc: '富咸', outer: '富勒姆' },
  'ipswich': { hkjc: '葉士域治', outer: '伊普斯維奇' },
  'ipswich town': { hkjc: '葉士域治', outer: '伊普斯維奇' },
  'leicester': { hkjc: '李斯特城', outer: '萊斯特城' },
  'leicester city': { hkjc: '李斯特城', outer: '萊斯特城' },
  'liverpool': { hkjc: '利物浦', outer: '利物浦' },
  'manchester city': { hkjc: '曼城', outer: '曼城' },
  'manchester united': { hkjc: '曼聯', outer: '曼聯' },
  'newcastle': { hkjc: '紐卡素', outer: '紐卡斯爾聯' },
  'newcastle united': { hkjc: '紐卡素', outer: '紐卡斯爾聯' },
  'nottingham forest': { hkjc: '諾定咸森林', outer: '諾丁漢森林' },
  'southampton': { hkjc: '修咸頓', outer: '南安普頓' },
  'tottenham': { hkjc: '熱刺', outer: '熱刺' },
  'tottenham hotspur': { hkjc: '熱刺', outer: '熱刺' },
  'west ham': { hkjc: '韋斯咸', outer: '西漢姆聯' },
  'west ham united': { hkjc: '韋斯咸', outer: '西漢姆聯' },
  'wolves': { hkjc: '狼隊', outer: '狼隊' },
  'wolverhampton wanderers': { hkjc: '狼隊', outer: '狼隊' },
  'leeds': { hkjc: '列斯聯', outer: '利茲聯' },
  'leeds united': { hkjc: '列斯聯', outer: '利茲聯' },
  'burnley': { hkjc: '般尼', outer: '伯恩利' },
  'sheffield utd': { hkjc: '錫菲聯', outer: '謝菲爾德聯' },
  'sheffield united': { hkjc: '錫菲聯', outer: '謝菲爾德聯' },
  'sheffield wednesday': { hkjc: '錫周三', outer: '謝菲爾德星期三' },
  'sunderland': { hkjc: '新特蘭', outer: '桑德蘭' },
  'middlesbrough': { hkjc: '米杜士堡', outer: '米德爾斯堡' },
  'coventry': { hkjc: '高雲地利', outer: '考文垂' },
  'coventry city': { hkjc: '高雲地利', outer: '考文垂' },
  'west brom': { hkjc: '西布朗', outer: '西布朗維奇' },
  'west bromwich albion': { hkjc: '西布朗', outer: '西布朗維奇' },
  'blackburn': { hkjc: '布力般流浪', outer: '布萊克本' },
  'blackburn rovers': { hkjc: '布力般流浪', outer: '布萊克本' },
  'norwich': { hkjc: '諾域治', outer: '諾維奇' },
  'norwich city': { hkjc: '諾域治', outer: '諾維奇' },
  'watford': { hkjc: '屈福特', outer: '沃特福德' },
  'swansea': { hkjc: '史雲斯', outer: '斯旺西' },
  'swansea city': { hkjc: '史雲斯', outer: '斯旺西' },
  'cardiff': { hkjc: '卡迪夫城', outer: '卡迪夫城' },
  'cardiff city': { hkjc: '卡迪夫城', outer: '卡迪夫城' },
  'birmingham': { hkjc: '伯明翰', outer: '伯明翰' },
  'birmingham city': { hkjc: '伯明翰', outer: '伯明翰' },
  'bristol city': { hkjc: '布里斯托城', outer: '布里斯托爾城' },
  'hull city': { hkjc: '侯城', outer: '赫爾城' },
  'luton': { hkjc: '盧頓', outer: '盧頓' },
  'luton town': { hkjc: '盧頓', outer: '盧頓' },
  'millwall': { hkjc: '米禾爾', outer: '米爾沃爾' },
  'oxford united': { hkjc: '牛津聯', outer: '牛津聯' },
  'plymouth': { hkjc: '普利茅夫', outer: '普利茅斯' },
  'portsmouth': { hkjc: '樸茨茅夫', outer: '樸茨茅斯' },
  'preston': { hkjc: '普雷斯頓', outer: '普雷斯頓' },
  'qpr': { hkjc: '昆士柏流浪', outer: '女王公園巡遊者' },
  'queens park rangers': { hkjc: '昆士柏流浪', outer: '女王公園巡遊者' },
  'stoke city': { hkjc: '史篤城', outer: '斯托克城' },
  'derby': { hkjc: '打比郡', outer: '德比郡' },
  'derby county': { hkjc: '打比郡', outer: '德比郡' },
  'wrexham': { hkjc: '域斯咸', outer: '雷克瑟姆' },
  'charlton': { hkjc: '查爾頓', outer: '查爾頓' },
  'bolton': { hkjc: '保頓', outer: '博爾頓' },
  'huddersfield': { hkjc: '哈特斯菲爾德', outer: '哈德斯菲爾德' },
  'reading': { hkjc: '雷丁', outer: '雷丁' },
  'barnsley': { hkjc: '班士利', outer: '巴恩斯利' },
  'wigan': { hkjc: '韋根', outer: '維岡競技' },
  'blackpool': { hkjc: '黑池', outer: '布萊克浦' },
  'rotherham': { hkjc: '洛達咸', outer: '羅瑟漢姆' },
  'wycombe': { hkjc: '韋甘比', outer: '韋康比流浪者' },
  'stockport county': { hkjc: '史托港', outer: '斯托克港' },
  'lincoln': { hkjc: '林肯城', outer: '林肯城' },
  'peterborough': { hkjc: '彼德堡', outer: '彼得堡聯' },
  'mansfield town': { hkjc: '曼斯菲', outer: '曼斯菲爾德' },
  'exeter city': { hkjc: '艾斯特城', outer: '埃克塞特城' },
  'leyton orient': { hkjc: '奧連特', outer: '萊頓東方' },
  'stevenage': { hkjc: '史提芬納治', outer: '斯蒂文尼奇' },
  'burton albion': { hkjc: '伯頓', outer: '伯頓' },
  'shrewsbury': { hkjc: '梳士貝利', outer: '什魯斯伯里' },
  'cambridge united': { hkjc: '劍橋聯', outer: '劍橋聯' },
  'northampton': { hkjc: '諾咸頓', outer: '北安普頓' },
  'crawley town': { hkjc: '卡維尼', outer: '克勞利' },
  'bristol rovers': { hkjc: '布里斯托流浪', outer: '布里斯托爾流浪' },
  // EFL League Two
  'accrington st': { hkjc: '阿克寧頓', outer: '阿克靈頓' },
  'accrington stanley': { hkjc: '阿克寧頓', outer: '阿克靈頓' },
  'colchester': { hkjc: '高車士打', outer: '科爾切斯特聯' },
  'colchester united': { hkjc: '高車士打', outer: '科爾切斯特聯' },
  'crewe': { hkjc: '克魯', outer: '克魯' },
  'crewe alexandra': { hkjc: '克魯', outer: '克魯' },
  'tranmere': { hkjc: '燦美爾', outer: '特蘭米爾' },
  'tranmere rovers': { hkjc: '燦美爾', outer: '特蘭米爾' },
  'gillingham': { hkjc: '基寧咸', outer: '吉林漢姆' },
  'barnet': { hkjc: '班列特', outer: '巴尼特' },
  'grimsby': { hkjc: '甘士比', outer: '格林斯比' },
  'grimsby town': { hkjc: '甘士比', outer: '格林斯比' },
  'oldham': { hkjc: '奧咸', outer: '奧爾德姆' },
  'oldham athletic': { hkjc: '奧咸', outer: '奧爾德姆' },
  'newport county': { hkjc: '紐波特郡', outer: '紐波特郡' },
  'walsall': { hkjc: '華素爾', outer: '沃爾索爾' },
  'bradford city': { hkjc: '巴拉福特', outer: '布拉德福德' },
  'doncaster': { hkjc: '唐卡士打', outer: '唐卡斯特' },
  'port vale': { hkjc: '維爾港', outer: '維爾港' },
  'notts county': { hkjc: '諾士郡', outer: '諾茨郡' },
  'mk dons': { hkjc: '米爾頓凱恩斯', outer: '米爾頓凱恩斯' },
  'afc wimbledon': { hkjc: '溫布頓', outer: '溫布爾登' },
  'salford city': { hkjc: '沙福特城', outer: '索爾福德城' },
  'swindon town': { hkjc: '史雲頓', outer: '斯溫頓' },
  'cheltenham': { hkjc: '車頓咸', outer: '切爾滕納姆' },
  'chesterfield': { hkjc: '車士打菲特', outer: '切斯特菲爾德' },
  'bromley': { hkjc: '布羅姆利', outer: '布羅姆利' },
  'fleetwood town': { hkjc: '費列活特', outer: '弗利特伍德' },
  'harrogate town': { hkjc: '哈洛格特', outer: '哈羅蓋特' },
  'barrow': { hkjc: '巴羅', outer: '巴羅' },
  'carlisle': { hkjc: '卡素爾', outer: '卡萊爾聯' },
  'morecambe': { hkjc: '摩甘比', outer: '莫克姆' },

  // Scotland & Northern Ireland
  'celtic': { hkjc: '些路迪', outer: '凱爾特人' },
  'rangers': { hkjc: '格拉斯哥流浪', outer: '流浪者' },
  'aberdeen': { hkjc: '鴨巴甸', outer: '阿伯丁' },
  'hearts': { hkjc: '赫斯', outer: '哈茨' },
  'heart of midlothian': { hkjc: '赫斯', outer: '哈茨' },
  'hibernian': { hkjc: '喜百年', outer: '希伯尼安' },
  'dundee': { hkjc: '登地', outer: '鄧迪FC' },
  'dundee utd': { hkjc: '登地聯', outer: '鄧迪聯' },
  'dundee united': { hkjc: '登地聯', outer: '鄧迪聯' },
  'kilmarnock': { hkjc: '基爾馬諾克', outer: '基馬諾克' },
  'motherwell': { hkjc: '馬瑟韋爾', outer: '馬瑟韋爾' },
  'st mirren': { hkjc: '聖美倫', outer: '聖米倫' },
  'st johnstone': { hkjc: '聖莊士東', outer: '聖約翰斯通' },
  'ross county': { hkjc: '羅斯郡', outer: '羅斯郡' },
  'livingston': { hkjc: '利雲斯頓', outer: '利文斯頓' },
  'falkirk': { hkjc: '福爾柯克', outer: '福爾柯克' },
  'ballymena united': { hkjc: '巴利米納聯', outer: '巴利米納聯' },
  'bangor': { hkjc: '班戈爾', outer: '班戈' },
  'linfield': { hkjc: '連菲特', outer: '林菲爾德' },
  'glentoran': { hkjc: '格倫杜蘭', outer: '格倫托蘭' },
  'cliftonville': { hkjc: '基福維利', outer: '克利夫頓維爾' },
  'crusaders': { hkjc: '十字軍', outer: '十字軍' },
  'larne': { hkjc: '拉恩', outer: '拉恩' },
  'coleraine': { hkjc: '高利寧', outer: '科爾雷恩' },
  'dungannon swifts': { hkjc: '鄧甘嫩', outer: '鄧甘嫩燕子' },
  'glenavon': { hkjc: '基拿雲', outer: '格倫納萬' },
  'portadown': { hkjc: '波達丹', outer: '波塔當' },
  'carrick rangers': { hkjc: '卡域克流浪', outer: '卡里克流浪者' },
  'limavady united': { hkjc: '利馬瓦迪聯', outer: '利馬瓦迪聯' },

  // Spain, Italy, Germany, France, Portugal, Netherlands, Belgium
  'real madrid': { hkjc: '皇家馬德里', outer: '皇家馬德里' },
  'barcelona': { hkjc: '巴塞隆拿', outer: '巴塞羅那' },
  'atletico madrid': { hkjc: '馬德里體育會', outer: '馬德里競技' },
  'athletic club': { hkjc: '畢爾包', outer: '畢爾巴鄂競技' },
  'real sociedad': { hkjc: '皇家蘇斯達', outer: '皇家社會' },
  'villarreal': { hkjc: '維拉利爾', outer: '比利亞雷亞爾' },
  'real betis': { hkjc: '貝迪斯', outer: '皇家貝蒂斯' },
  'sevilla': { hkjc: '西維爾', outer: '塞維利亞' },
  'valencia': { hkjc: '華倫西亞', outer: '瓦倫西亞' },
  'girona': { hkjc: '基羅納', outer: '赫羅納' },
  'inter': { hkjc: '國際米蘭', outer: '國際米蘭' },
  'ac milan': { hkjc: 'AC米蘭', outer: 'AC米蘭' },
  'juventus': { hkjc: '祖雲達斯', outer: '尤文圖斯' },
  'napoli': { hkjc: '拿玻里', outer: '那不勒斯' },
  'atalanta': { hkjc: '阿特蘭大', outer: '亞特蘭大' },
  'as roma': { hkjc: '羅馬', outer: '羅馬' },
  'roma': { hkjc: '羅馬', outer: '羅馬' },
  'lazio': { hkjc: '拉素', outer: '拉齊奧' },
  'fiorentina': { hkjc: '費倫天拿', outer: '佛羅倫薩' },
  'bologna': { hkjc: '博洛尼亞', outer: '博洛尼亞' },
  'bayern munich': { hkjc: '拜仁慕尼黑', outer: '拜仁慕尼黑' },
  'bayern münchen': { hkjc: '拜仁慕尼黑', outer: '拜仁慕尼黑' },
  'borussia dortmund': { hkjc: '多蒙特', outer: '多特蒙德' },
  'bayer leverkusen': { hkjc: '利華古遜', outer: '勒沃庫森' },
  'rb leipzig': { hkjc: 'RB萊比錫', outer: '萊比錫紅牛' },
  'eintracht frankfurt': { hkjc: '法蘭克福', outer: '法蘭克福' },
  'paris saint germain': { hkjc: '巴黎聖日耳門', outer: '巴黎聖日耳曼' },
  'marseille': { hkjc: '馬賽', outer: '馬賽' },
  'monaco': { hkjc: '摩納哥', outer: '摩納哥' },
  'lyon': { hkjc: '里昂', outer: '里昂' },
  'lille': { hkjc: '里爾', outer: '里爾' },
  'benfica': { hkjc: '賓菲加', outer: '本菲卡' },
  'fc porto': { hkjc: '波圖', outer: '波爾圖' },
  'porto': { hkjc: '波圖', outer: '波爾圖' },
  'sporting cp': { hkjc: '士砵亭', outer: '葡萄牙體育' },
  'ajax': { hkjc: '阿積士', outer: '阿賈克斯' },
  'psv eindhoven': { hkjc: '燕豪芬', outer: '埃因霍溫' },
  'feyenoord': { hkjc: '飛燕諾', outer: '費耶諾德' },

  // Australia, Asia, Middle East, Israel, Africa
  'melbourne victory': { hkjc: '墨爾本勝利', outer: '墨爾本勝利' },
  'melbourne city': { hkjc: '墨爾本城', outer: '墨爾本城' },
  'sydney': { hkjc: 'FC悉尼', outer: '悉尼FC' },
  'sydney fc': { hkjc: 'FC悉尼', outer: '悉尼FC' },
  'western sydney wanderers': { hkjc: '西悉尼流浪者', outer: '西悉尼流浪者' },
  'brisbane roar': { hkjc: '布里斯班獅吼', outer: '布里斯班獅吼' },
  'perth glory': { hkjc: '珀斯光輝', outer: '珀斯光榮' },
  'adelaide united': { hkjc: '阿德萊德聯', outer: '阿德萊德聯' },
  'central coast mariners': { hkjc: '中岸水手', outer: '中央海岸水手' },
  'newcastle jets': { hkjc: '紐卡素噴射機', outer: '紐卡斯爾噴氣機' },
  'wellington phoenix': { hkjc: '威靈頓鳳凰', outer: '惠靈頓鳳凰' },
  'macarthur': { hkjc: '麥克阿瑟FC', outer: '麥克阿瑟FC' },
  'auckland': { hkjc: '奧克蘭FC', outer: '奧克蘭FC' },
  'kuching fa': { hkjc: '古晉市', outer: '古晉FA' },
  'penang': { hkjc: '檳城', outer: '檳城' },
  'al-hilal saudi fc': { hkjc: '希拉爾', outer: '利雅得新月' },
  'al-nassr': { hkjc: '艾納斯', outer: '利雅得勝利' },
  'al-ittihad fc': { hkjc: '伊蒂哈德', outer: '吉達聯合' },
  'al-ahli jeddah': { hkjc: '吉達艾阿里', outer: '吉達國民' },
  'al saqer': { hkjc: '艾沙格', outer: '薩克爾' },
  'hajer': { hkjc: '哈傑爾', outer: '哈傑爾' },
  'buriram united': { hkjc: '武里南聯', outer: '武里南聯' },
  'bg pathum united': { hkjc: '巴吞聯', outer: '巴吞聯' },
  'chiangrai united': { hkjc: '清萊聯', outer: '清萊聯' },
  'port fc': { hkjc: '泰港', outer: '泰港FC' },
  'shabab al-ahli dubai': { hkjc: '沙巴柏阿爾艾利杜拜', outer: '迪拜青年國民' },
  'shabab al ahli dubai': { hkjc: '沙巴柏阿爾艾利杜拜', outer: '迪拜青年國民' },
  'al-ittihad kalba': { hkjc: '伊蒂哈德卡爾巴', outer: '卡爾巴聯合' },
  'al wahda fc': { hkjc: '阿爾華達', outer: '阿布扎比統一' },
  'hatta sc': { hkjc: '哈塔', outer: '哈塔' },
  'al-jazira': { hkjc: '艾查捷拉', outer: '阿布扎比半島' },
  'baniyas sc': { hkjc: '般尼亞斯', outer: '班尼亞斯' },
  'oman club': { hkjc: '阿曼球會', outer: '阿曼俱樂部' },
  'ibri': { hkjc: '伊布里', outer: '伊布里' },
  'al-nahda': { hkjc: '艾納達', outer: '阿爾納達' },
  'fanja': { hkjc: '法恩查', outer: '法恩查' },
  'al nasr sc': { hkjc: '納斯爾', outer: '阿曼納斯爾' },
  'beitar jerusalem': { hkjc: '耶路撒冷比達', outer: '耶路撒冷貝塔爾' },
  'bnei sakhnin': { hkjc: '沙克尼', outer: '薩赫寧' },
  'hapoel petah tikva': { hkjc: '彼達迪華夏普爾', outer: '佩塔提克瓦夏普爾' },
  'maccabi haifa': { hkjc: '海法馬卡比', outer: '海法馬卡比' },
  'ironi tiberias': { hkjc: '提比里亞', outer: '提比里亞伊羅尼' },
  'maccabi petah tikva': { hkjc: '彼達迪華馬卡比', outer: '佩塔提克瓦馬卡比' },
  'ironi kiryat shmona': { hkjc: '基耶舒莫納', outer: '基爾史莫納夏普爾' },
  'hapoel katamon': { hkjc: '耶路撒冷夏普爾', outer: '耶路撒冷夏普爾' },
  'al minaa basra': { hkjc: '巴斯拉港', outer: '巴士拉港' },
  'al shorta': { hkjc: '巴格達警察', outer: '巴格達警察' },
  'naft': { hkjc: '巴格達石油', outer: '巴格達石油' },
  "al zawra'a": { hkjc: '薩烏拉', outer: '扎瓦拉' },
  'baladiyyat al mehalla': { hkjc: '馬哈拉市政', outer: '馬哈拉市政' },
  'proxy': { hkjc: '普羅克西', outer: '普羅克西' },
  'el dakhleya': { hkjc: '達克萊耶', outer: '達克萊耶' },
  'el mansura': { hkjc: '曼蘇拉', outer: '曼蘇拉' },
  'masar': { hkjc: '馬薩爾', outer: '馬薩爾' },
  'haras el hodood': { hkjc: '邊防軍', outer: '埃及邊防軍' },
  'pharco': { hkjc: '法爾科', outer: '法爾科' },
  'la viena fc': { hkjc: '拉維耶納', outer: '拉維耶納' },
  'tersana': { hkjc: '特薩納', outer: '特薩納' },
  'tanta sc': { hkjc: '坦塔', outer: '坦塔' },
  'mega sport': { hkjc: '美加體育', outer: '美加體育' },
  'fountain gate': { hkjc: '噴泉門', outer: '噴泉門' },
  'geita gold': { hkjc: '蓋塔黃金', outer: '蓋塔黃金' },
  'mufulira wanderers': { hkjc: '穆富利拉流浪者', outer: '穆富利拉流浪者' },
  'red arrows': { hkjc: '紅箭', outer: '紅箭' },
  "al buqa'a": { hkjc: '布卡', outer: '布卡' },
  'shabab al ordon': { hkjc: '約旦青年', outer: '約旦青年' },
  'mc saida': { hkjc: '賽達', outer: '賽達' },
  'koléa': { hkjc: '科萊亞', outer: '科萊亞' },
  'wa mostaganem': { hkjc: '莫斯塔加內姆', outer: '莫斯塔加內姆' },
  'usm el harrach': { hkjc: '哈拉什', outer: '哈拉什' },
};

// Dynamic runtime dictionary populated automatically from bfdata_ut.js + persistent cache
const DYNAMIC_LEAGUE_DUAL = new Map();
const DYNAMIC_TEAM_DUAL = new Map();

const CACHE_FILE = path.join(__dirname, '..', 'data', 'translation_cache.json');
let autoCache = { leagues: {}, teams: {} };

function loadAutoCache() {
  try {
    if (fs.existsSync(CACHE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        autoCache = {
          leagues: parsed.leagues || {},
          teams: parsed.teams || {},
        };
      }
    }
  } catch (_e) {
    // ignore corrupt cache
  }
}

function saveAutoCache() {
  try {
    fs.mkdirSync(path.dirname(CACHE_FILE), { recursive: true });
    fs.writeFileSync(CACHE_FILE, JSON.stringify(autoCache, null, 2), 'utf8');
  } catch (_e) {
    // non-fatal
  }
}

loadAutoCache();

function hasLatin(str) {
  return /[A-Za-z]{2,}/.test(String(str || ''));
}

function normKey(raw) {
  return String(raw || '')
    .toLowerCase()
    .replace(/\b(fc|sc|cf|afc|ac|as|fk|sk|bk|cd|ud|sd|rc|club)\b/g, ' ')
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, ' ')
    .trim();
}

function registerDynamicMapping(type, enName, hkjcName, outerName) {
  const rawK = String(enName || '').trim().toLowerCase();
  const nK = normKey(enName);
  if (!rawK && !nK) return;
  const val = {
    hkjc: hkjcName || outerName || enName,
    outer: outerName || hkjcName || enName,
  };
  const target = type === 'league' ? DYNAMIC_LEAGUE_DUAL : DYNAMIC_TEAM_DUAL;
  if (rawK) target.set(rawK, val);
  if (nK) target.set(nK, val);
}

function translateGenericLeagueWithCountry(rawName, country) {
  const cKey = String(country || '').trim().toLowerCase();
  const cZh = COUNTRY_ZH[cKey];
  if (!cZh) return null;
  const low = String(rawName || '').trim().toLowerCase();
  let suffix = '聯賽';
  if (/super league|premier league|premiership|pro league|professional league|ligi kuu/.test(low)) suffix = '超';
  else if (/championship|division 1|first division|ligue 2|serie b|2\. bundesliga|second league/.test(low)) suffix = '甲';
  else if (/division 2|league two|third/.test(low)) suffix = '乙';
  else if (/cup|pokal|copa|coupe|trophy/.test(low)) suffix = '盃';
  return { hkjc: `${cZh.hkjc}${suffix}`, outer: `${cZh.outer}${suffix}` };
}

function lookupDualLeague(rawName, leagueId = 0, country = '') {
  if (leagueId && LEAGUE_BY_ID_DUAL[leagueId]) {
    return LEAGUE_BY_ID_DUAL[leagueId];
  }
  const exact = String(rawName || '').trim().toLowerCase();
  const cKey = String(country || '').trim().toLowerCase();

  // Disambiguate generic names like "Super League", "Division 1", "Premier League", "League" using country first
  const isAmbiguous =
    /^(super league|premier league|premiership|division 1|division 2|second league|first division|league|pro league|professional league|cup)$/i.test(
      exact
    );
  if (isAmbiguous && cKey) {
    const byCountry = translateGenericLeagueWithCountry(rawName, cKey);
    if (byCountry) return byCountry;
  }

  if (LEAGUE_DUAL[exact]) return LEAGUE_DUAL[exact];
  if (DYNAMIC_LEAGUE_DUAL.has(exact)) return DYNAMIC_LEAGUE_DUAL.get(exact);
  const nk = normKey(rawName);
  if (LEAGUE_DUAL[nk]) return LEAGUE_DUAL[nk];
  if (DYNAMIC_LEAGUE_DUAL.has(nk)) return DYNAMIC_LEAGUE_DUAL.get(nk);

  const cacheKey = cKey ? `${cKey}::${exact}` : exact;
  if (autoCache.leagues[cacheKey]) return autoCache.leagues[cacheKey];
  if (autoCache.leagues[exact]) return autoCache.leagues[exact];

  if (cKey) {
    const byCountry = translateGenericLeagueWithCountry(rawName, cKey);
    if (byCountry) return byCountry;
  }
  return { hkjc: rawName || '聯賽', outer: rawName || '聯賽' };
}

function lookupDualTeam(rawName) {
  const exact = String(rawName || '').trim().toLowerCase();
  if (TEAM_DUAL[exact]) return TEAM_DUAL[exact];
  if (DYNAMIC_TEAM_DUAL.has(exact)) return DYNAMIC_TEAM_DUAL.get(exact);
  const nk = normKey(rawName);
  if (TEAM_DUAL[nk]) return TEAM_DUAL[nk];
  if (DYNAMIC_TEAM_DUAL.has(nk)) return DYNAMIC_TEAM_DUAL.get(nk);
  if (autoCache.teams[exact]) return autoCache.teams[exact];
  if (autoCache.teams[nk]) return autoCache.teams[nk];

  // Suffix-stripped fallback (e.g. "Arsenal W" / "Chelsea U21")
  const suffixMatch = exact.match(/^(.+?)\s+(u\d{2}|women|w|b|ii|reserves)$/i);
  if (suffixMatch) {
    const base = lookupDualTeam(suffixMatch[1]);
    const tag = /women|^w$/i.test(suffixMatch[2]) ? '女足' : suffixMatch[2].toUpperCase();
    if (base.hkjc !== suffixMatch[1]) {
      return { hkjc: `${base.hkjc}${tag}`, outer: `${base.outer}${tag}` };
    }
  }
  return { hkjc: rawName || '', outer: rawName || '' };
}

/**
 * Batch-translate any remaining untranslated foreign league/team names via Google Translate (zh-TW)
 * and persist into data/translation_cache.json so future runs require zero extra requests.
 */
async function translateBatchOnline(texts) {
  if (!texts.length) return [];
  const results = [];
  // Chunk by 20 lines to keep URL safe and fast
  for (let i = 0; i < texts.length; i += 20) {
    const chunk = texts.slice(i, i + 20);
    const joined = chunk.join('\n');
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=zh-TW&dt=t&q=${encodeURIComponent(joined)}`;
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': 'Mozilla/5.0' },
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) {
        results.push(...chunk);
        continue;
      }
      const data = await res.json();
      const translatedFull = Array.isArray(data?.[0]) ? data[0].map((seg) => seg[0] || '').join('') : '';
      const lines = translatedFull.split('\n').map((s) => s.trim());
      for (let j = 0; j < chunk.length; j += 1) {
        results.push(lines[j] || chunk[j]);
      }
    } catch (_e) {
      results.push(...chunk);
    }
  }
  return results;
}

async function autoTranslateMatches(matches) {
  const missingTeams = new Set();
  const missingLeagues = new Map(); // cacheKey -> rawName

  for (const m of matches || []) {
    if (hasLatin(m.homeHkjc) || hasLatin(m.homeOuter)) missingTeams.add(m.homeEn || m.homeHkjc);
    if (hasLatin(m.awayHkjc) || hasLatin(m.awayOuter)) missingTeams.add(m.awayEn || m.awayHkjc);
    if (hasLatin(m.leagueHkjc) || hasLatin(m.leagueOuter)) {
      const raw = m.leagueEn || m.leagueHkjc;
      missingLeagues.set(raw.trim().toLowerCase(), raw);
    }
  }

  let updatedCache = false;
  const teamArr = [...missingTeams].filter(Boolean);
  if (teamArr.length) {
    const translated = await translateBatchOnline(teamArr);
    for (let i = 0; i < teamArr.length; i += 1) {
      const orig = teamArr[i];
      const zh = translated[i];
      if (zh && !hasLatin(zh)) {
        const entry = { hkjc: zh, outer: zh };
        autoCache.teams[orig.trim().toLowerCase()] = entry;
        autoCache.teams[normKey(orig)] = entry;
        updatedCache = true;
      }
    }
  }

  const lgEntries = [...missingLeagues.entries()];
  if (lgEntries.length) {
    const translated = await translateBatchOnline(lgEntries.map((x) => x[1]));
    for (let i = 0; i < lgEntries.length; i += 1) {
      const [key] = lgEntries[i];
      const zh = translated[i];
      if (zh && !hasLatin(zh)) {
        autoCache.leagues[key] = { hkjc: zh, outer: zh };
        updatedCache = true;
      }
    }
  }

  if (updatedCache) {
    saveAutoCache();
  }

  // Re-apply translated names to matches in-place
  for (const m of matches || []) {
    if (hasLatin(m.homeHkjc) || hasLatin(m.homeOuter)) {
      const h = lookupDualTeam(m.homeEn || m.homeHkjc);
      m.homeHkjc = h.hkjc;
      m.homeOuter = h.outer;
      m.homeHk = m.isHkjc ? h.hkjc : h.outer;
    }
    if (hasLatin(m.awayHkjc) || hasLatin(m.awayOuter)) {
      const a = lookupDualTeam(m.awayEn || m.awayHkjc);
      m.awayHkjc = a.hkjc;
      m.awayOuter = a.outer;
      m.awayHk = m.isHkjc ? a.hkjc : a.outer;
    }
    if (hasLatin(m.leagueHkjc) || hasLatin(m.leagueOuter)) {
      const lg = lookupDualLeague(m.leagueEn || m.leagueHkjc, m.leagueId || 0, m.leagueCountry || '');
      m.leagueHkjc = lg.hkjc;
      m.leagueOuter = lg.outer;
      m.leagueHk = m.isHkjc ? lg.hkjc : lg.outer;
    }
  }
}

module.exports = {
  LEAGUE_DUAL,
  LEAGUE_BY_ID_DUAL,
  TEAM_DUAL,
  COUNTRY_ZH,
  hasLatin,
  registerDynamicMapping,
  lookupDualLeague,
  lookupDualTeam,
  autoTranslateMatches,
};
