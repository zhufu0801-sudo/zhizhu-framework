// Chinese words in a Japanese answer.
//
// A Japanese answer once said 「最晚発注日」: the model had the Chinese name of the field (最晚下单日) and the
// Japanese one (最遅発注日) in front of it and wrote half of each. The system prompt already asks for Japanese
// only; this is the check after the answer, in the same way numbers and counts are checked: the program finds it,
// the model is asked once to rewrite, and what is still there is recorded with the run.
//
// How it is found: the characters below are the 1,371 of the 3,755 everyday Chinese characters (GB 2312 level 1)
// that Japanese text does not use at all (they are not in JIS X 0208 nor in its usual extensions): simplified
// forms such as 晚 单 库 订 购 and words such as 这 们 吗. A run of kanji holding one of them is a Chinese spelling.
// What is written the same way in the question or in what the tools returned is left alone: that is a name or a
// value quoted from the data (a customer called 张伟, a product name), not the model's own wording. So a run passes
// when the data holds it as it stands, or when nothing Chinese is left of it once the data's own words are taken
// out (「张伟様」: 张伟 is in the data). 「最晚発注日」 does not pass: the data's word is 最晚下单日, and that is not in it.
// Only Japanese answers are checked. Kana in a Chinese answer is a different mistake and is not looked for here.
const CHINESE_ONLY = new Set(
  '啊哎唉皑蔼爱氨胺肮盎翱袄扒吧疤靶坝罢爸摆败扳颁办绊帮梆绑镑谤饱报鲍辈贝钡狈备惫苯绷甭泵蹦笔毕毙币痹闭边编贬变辩辫标膘鳖憋别瘪濒滨宾摈饼拨钵铂脖驳补步财睬踩惭灿苍舱仓沧糙厕侧测层蹭茬' +
  '查碴搽诧搀掺馋谗缠铲产阐颤场尝长偿肠畅钞巢吵车扯彻郴尘沉陈衬撑惩诚骋迟驰齿炽宠踌筹绸瞅橱锄雏滁础储搐处传疮闯创锤纯绰词赐聪囱丛凑蹿篡窜错达瘩傣带贷单郸掸氮惮诞弹挡荡捣岛导蹬瞪凳邓敌' +
  '涤翟递缔颠掂滇碘靛垫电惦碉叼刁钓调爹碟谍叠盯钉顶锭订丢东懂动栋侗冻陡犊读赌镀妒锻缎兑队对墩吨顿囤钝掇哆夺垛躲朵跺剁鹅额讹恶饿尔饵洱贰发罚阀珐矾钒烦贩饭仿访纺啡飞诽废费酚纷坟奋份愤粪' +
  '丰枫锋风疯冯缝讽凤肤辐氟涪抚辅赋复负讣妇缚噶嘎该钙溉秆赣冈刚钢纲岗篙糕搞镐搁鸽胳疙阁铬给埂龚宫巩贡钩沟构购够咕蛊顾剐关观馆惯贯逛规归龟闺轨诡柜贵刽辊滚锅过氦骇憨韩焊汉夯嚎郝菏阂鹤贺' +
  '嘿哼轰烘鸿红壶唬护沪户哗华划话怀欢环还缓换唤痪焕涣磺谎挥辉毁贿秽烩汇讳诲绘荤浑伙获货祸击圾积饥讥鸡姬绩缉极辑级挤蓟剂济计记际继纪夹荚颊贾钾驾歼监坚笺间艰缄茧检碱硷拣捡简俭减槛鉴贱见' +
  '键舰剑饯渐溅涧浆桨奖讲酱胶浇骄娇搅铰矫侥饺缴绞轿较揭秸阶节洁结诫紧锦仅谨进靳烬劲荆鲸惊经颈镜痉竞净揪纠驹举锯俱剧鹃绢撅觉诀绝钧军骏咖卡开凯砍炕烤坷棵磕颗壳渴课啃垦恳抠库裤垮挎块筷侩' +
  '宽矿眶旷亏盔岿窥馈溃捆扩阔垃蜡腊啦赖蓝栏拦篮阑兰澜谰揽览懒缆烂滥捞劳佬涝乐镭垒类棱篱离鲤荔丽厉砾历傈沥俩联莲连镰涟帘敛脸链炼练两辆晾谅疗辽撂镣猎磷临邻鳞赁拎龄铃灵岭领另馏刘龙聋咙笼' +
  '垄拢陇娄搂篓卢颅庐掳卤虏鲁赂潞录陆驴吕铝侣缕虑氯滤绿峦挛孪滦抡轮伦仑沦纶论萝罗逻锣箩骡骆络妈玛码蚂马骂吗买卖迈瞒馒满谩锚铆贸么玫酶霉镁每门闷们锰眯醚谜觅幂绵缅瞄庙灭抿悯闽鸣铭谬摹蘑' +
  '谋亩哪呐钠纳氖奶难囊挠脑恼闹淖呢馁妮拟你腻蔫撵酿鸟聂孽啮镊镍您柠狞宁拧泞扭钮纽脓浓农疟挪诺鸥呕沤啪趴帕盘盼乓庞耪刨跑呸赔喷砰抨鹏碰坯毗啤骗飘撇拼频贫乒评泼颇扑铺莆谱柒沏歧脐齐骑岂启' +
  '讫掐牵扦钎铅迁签谦钱钳谴堑枪呛墙蔷强抢锹桥瞧乔侨撬翘俏窍钦亲轻氢倾氰顷请庆琼穷趋驱龋颧权醛劝炔瘸鹊榷确瓤嚷让饶扰绕热韧认纫扔荣绒软锐闰润萨鳃赛叁伞嗓丧搔骚扫涩杀纱傻啥煞筛删闪陕赡缮' +
  '墒伤赏晌捎烧绍赊摄慑涉设砷绅审婶肾渗绳胜圣师狮诗时蚀实识驶势适释饰视试瘦兽输书赎术树竖耍摔甩帅拴谁顺说硕烁丝饲耸怂颂讼诵擞苏僳诉肃虽绥岁孙损缩琐锁塌她獭挞蹋酞态坍摊贪瘫滩坛谭谈碳叹' +
  '汤搪膛倘躺趟烫绦讨腾誊踢锑题屉舔贴铁厅烃酮铜彤捅统偷头秃图涂团颓蜕吞拖鸵驮驼椭挖洼袜顽烷晚惋韦违桅围为潍维苇伟伪纬喂谓卫闻纹稳问嗡挝蜗涡窝卧呜钨乌污诬芜吴捂坞雾务误硒矽嘻锡牺烯袭习' +
  '媳铣戏细虾辖吓锨鲜纤贤衔闲显险现县馅宪线厢镶乡详响项萧嚣销晓啸协胁谐泻谢锌衅兴邢汹锈绣须许酗绪续轩悬选癣绚勋询寻驯汛训讯逊压鸦鸭丫蚜哑亚讶阉盐严颜阎艳厌砚唁焰谚验鸯杨扬疡阳氧养样摇' +
  '尧窑谣舀药爷页业铱颐遗仪胰蚁艺亿忆义诣议谊译异绎荫阴银饮隐樱婴鹰应缨莹萤营荧蝇赢颖哟拥佣臃痈恿优忧邮铀诱榆舆俞鱼渔娱屿语喻狱预驭鸳辕园员圆缘远约跃钥阅郧陨运蕴酝晕砸杂灾载咱攒暂赞赃' +
  '脏凿枣灶责择则泽贼赠喳轧铡闸眨栅榨诈斋债毡盏斩辗崭蘸栈战绽漳张涨帐账胀赵蛰辙锗这贞针侦诊镇阵挣睁狰怔帧郑证吱织职执值侄纸挚掷帜质盅钟终种肿众诌轴皱骤诸诛烛拄瞩蛀贮铸驻拽专砖转赚桩妆' +
  '锥赘坠缀谆桌浊兹资淄籽渍鬃综总纵邹揍诅组钻',
);
const HAN_RUN = /[\p{Script=Han}々〆]+/gu;

// answer: the text; language: 'ja' | 'zh-CN' | 'en'; known: the question and the tool results as text.
// Returns the Chinese spellings found (each once, at most 8), e.g. ['最晚発注日'].
export function strayChinese(answer, language, known = []) {
  if (language !== 'ja') return [];
  // Code and addresses are not wording.
  const text = String(answer || '').replace(/```[\s\S]*?```/g, ' ').replace(/`[^`\n]*`/g, ' ').replace(/https?:\/\/\S+/g, ' ');
  const chinese = (run) => [...run].some((c) => CHINESE_ONLY.has(c));
  const seen = new Set(), sources = known.map((k) => String(k || ''));
  let words = null; // the data's own Chinese words, longest first; collected only when a run needs them
  for (const [run] of text.matchAll(HAN_RUN)) {
    if (seen.has(run) || !chinese(run) || sources.some((s) => s.includes(run))) continue;
    words ||= [...new Set(sources.flatMap((s) => (s.length > 400000 ? [] : s.match(HAN_RUN) || [])).filter((w) => w.length >= 2 && chinese(w)))].sort((a, b) => b.length - a.length).slice(0, 5000);
    let rest = run;
    for (const w of words) if (rest.includes(w)) rest = rest.split(w).join(' ');
    if (!chinese(rest)) continue;
    seen.add(run);
    if (seen.size >= 8) break;
  }
  return [...seen];
}
