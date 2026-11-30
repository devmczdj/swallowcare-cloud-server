(function () {
  "use strict";

  var DEPARTMENTS = [
    {
      id: "dept-scut",
      name: "华南理工康复实验室",
      shortName: "华南理工康复实验室",
      deviceTotal: 6,
      deviceActive: 4,
      deviceIdle: 2,
      deviceDisabled: 0,
      reportCount: 112,
      normalCount: 106,
      attentionCount: 6,
      rawStorageGB: 4.8,
      pendingReuploadCount: 0,
      powerCutMarkCount: 2,
      memberCount: 8,
      wechatUserCount: 42,
      leadName: "周明远",
      location: "五山校区康复工程楼三层"
    },
    {
      id: "dept-sysu3",
      name: "中山三院康复医学科",
      shortName: "中山三院康复医学科",
      deviceTotal: 5,
      deviceActive: 5,
      deviceIdle: 0,
      deviceDisabled: 0,
      reportCount: 84,
      normalCount: 78,
      attentionCount: 6,
      rawStorageGB: 3.7,
      pendingReuploadCount: 0,
      powerCutMarkCount: 1,
      memberCount: 6,
      wechatUserCount: 38,
      leadName: "梁慧敏",
      location: "天河院区住院部七楼吞咽评估室"
    },
    {
      id: "dept-gy2",
      name: "广医二院神经内科",
      shortName: "广医二院神经内科",
      deviceTotal: 4,
      deviceActive: 3,
      deviceIdle: 0,
      deviceDisabled: 1,
      reportCount: 50,
      normalCount: 46,
      attentionCount: 4,
      rawStorageGB: 2.3,
      pendingReuploadCount: 1,
      powerCutMarkCount: 1,
      memberCount: 5,
      wechatUserCount: 26,
      leadName: "郑国强",
      location: "昌岗院区神经功能检查室"
    },
    {
      id: "dept-gdph",
      name: "省人民医院老年医学科",
      shortName: "省人民医院老年医学科",
      deviceTotal: 3,
      deviceActive: 3,
      deviceIdle: 0,
      deviceDisabled: 0,
      reportCount: 38,
      normalCount: 35,
      attentionCount: 3,
      rawStorageGB: 1.6,
      pendingReuploadCount: 0,
      powerCutMarkCount: 1,
      memberCount: 4,
      wechatUserCount: 20,
      leadName: "何婉仪",
      location: "东川院区老年综合评估中心"
    }
  ];

  var REFERENCE_RANGES = {
    avgDurationSec: {
      key: "avgDurationSec",
      label: "平均每次吞咽用时",
      unit: "秒",
      normalMin: 0.70,
      normalMax: 1.00,
      scaleMin: 0.40,
      scaleMax: 1.50,
      normalText: "正常 0.70–1.00 秒"
    },
    maxDurationSec: {
      key: "maxDurationSec",
      label: "最慢单次吞咽用时",
      unit: "秒",
      normalMin: 0.70,
      normalMax: 1.20,
      scaleMin: 0.40,
      scaleMax: 1.60,
      normalText: "正常 0.70–1.20 秒"
    },
    muscleResponseSec: {
      key: "muscleResponseSec",
      label: "肌肉响应",
      unit: "秒",
      normalMin: 0.25,
      normalMax: 0.45,
      scaleMin: 0.10,
      scaleMax: 0.75,
      normalText: "正常 0.25–0.45 秒"
    },
    residueSound: {
      key: "residueSound",
      label: "最高咽后残留水声",
      unit: "",
      normalMin: 0.00,
      normalMax: 0.80,
      scaleMin: 0.00,
      scaleMax: 1.20,
      normalText: "正常 0.00–0.80"
    }
  };

  var DEVICES = [
    {
      id: "NS-0108",
      deptId: "dept-scut",
      deptName: "华南理工康复实验室",
      status: "active",
      station: "吞咽生物力学二室 01 号上位机",
      custodian: "林志远",
      boundDate: "2026-03-12",
      lastSyncAt: "2026-11-22 09:16",
      firmware: "V1.0.4",
      transferMode: "数据线与存储卡双模",
      uploadCount: 34,
      wechatAuth: {
        subjectName: "张建国",
        phone: "13800136812",
        relation: "本人手机号",
        scope: "仅限查阅本人评估报告与恢复趋势（只读）",
        validity: "长期有效",
        enabled: true,
        updatedAt: "2026-11-22 09:18"
      },
      note: "微秒单时钟四通道采集正常，最近完成张建国 5 次吞咽记录上传。"
    },
    {
      id: "NS-0101",
      deptId: "dept-scut",
      deptName: "华南理工康复实验室",
      status: "active",
      station: "吞咽生物力学一室 01 号上位机",
      custodian: "周明远",
      boundDate: "2026-02-18",
      lastSyncAt: "2026-11-23 11:05",
      firmware: "V1.0.4",
      transferMode: "数据线与存储卡双模",
      uploadCount: 31,
      wechatAuth: {
        subjectName: "刘佩兰",
        phone: "13922104819",
        relation: "本人手机号",
        scope: "仅限查阅本人评估报告与恢复趋势（只读）",
        validity: "长期有效",
        enabled: true,
        updatedAt: "2026-11-23 11:10"
      },
      note: "日常科研与临床对照评估主力终端。"
    },
    {
      id: "NS-0103",
      deptId: "dept-scut",
      deptName: "华南理工康复实验室",
      status: "active",
      station: "吞咽生物力学一室 02 号上位机",
      custodian: "苏晓彤",
      boundDate: "2026-02-20",
      lastSyncAt: "2026-11-23 09:42",
      firmware: "V1.0.4",
      transferMode: "数据线与存储卡双模",
      uploadCount: 25,
      wechatAuth: {
        subjectName: "黄耀文",
        phone: "13609087732",
        relation: "家属代管手机号",
        scope: "仅限查阅本人评估报告与恢复趋势（只读）",
        validity: "90 天内有效",
        enabled: true,
        updatedAt: "2026-11-21 16:05"
      },
      note: "表面肌电双通道基线平稳。"
    },
    {
      id: "NS-0105",
      deptId: "dept-scut",
      deptName: "华南理工康复实验室",
      status: "active",
      station: "吞咽生物力学二室 02 号上位机",
      custodian: "陈俊杰",
      boundDate: "2026-03-05",
      lastSyncAt: "2026-11-21 15:28",
      firmware: "V1.0.4",
      transferMode: "数据线与存储卡双模",
      uploadCount: 22,
      wechatAuth: {
        subjectName: "郭秀英",
        phone: "13570219934",
        relation: "本人手机号",
        scope: "仅限查阅本人评估报告与恢复趋势（只读）",
        validity: "长期有效",
        enabled: true,
        updatedAt: "2026-11-21 15:35"
      },
      note: "存储卡离线采集后由上位机统一核对上传。"
    },
    {
      id: "NS-0110",
      deptId: "dept-scut",
      deptName: "华南理工康复实验室",
      status: "idle",
      station: "设备耗材柜 A2 备用位",
      custodian: "周明远",
      boundDate: "2026-04-10",
      lastSyncAt: "2026-11-12 17:20",
      firmware: "V1.0.4",
      transferMode: "数据线与存储卡双模",
      uploadCount: 0,
      wechatAuth: {
        subjectName: "暂未绑定受试者",
        phone: "",
        relation: "待分配",
        scope: "仅限查阅本人评估报告与恢复趋势（只读）",
        validity: "暂停查阅",
        enabled: false,
        updatedAt: "2026-11-12 17:20"
      },
      note: "已完成传感器自检，处于科室备用空闲状态。"
    },
    {
      id: "NS-0112",
      deptId: "dept-scut",
      deptName: "华南理工康复实验室",
      status: "idle",
      station: "设备耗材柜 A3 备用位",
      custodian: "林志远",
      boundDate: "2026-05-08",
      lastSyncAt: "2026-11-10 10:00",
      firmware: "V1.0.3",
      transferMode: "数据线与存储卡双模",
      uploadCount: 0,
      wechatAuth: {
        subjectName: "暂未绑定受试者",
        phone: "",
        relation: "待分配",
        scope: "仅限查阅本人评估报告与恢复趋势（只读）",
        validity: "暂停查阅",
        enabled: false,
        updatedAt: "2026-11-10 10:00"
      },
      note: "备用终端，随时可投入受试者评估。"
    },
    {
      id: "NS-0201",
      deptId: "dept-sysu3",
      deptName: "中山三院康复医学科",
      status: "active",
      station: "吞咽造影旁路评估台 01",
      custodian: "梁慧敏",
      boundDate: "2026-03-01",
      lastSyncAt: "2026-11-23 10:38",
      firmware: "V1.0.4",
      transferMode: "数据线与存储卡双模",
      uploadCount: 21,
      wechatAuth: {
        subjectName: "梁伯驹",
        phone: "13711498203",
        relation: "本人手机号",
        scope: "仅限查阅本人评估报告与恢复趋势（只读）",
        validity: "长期有效",
        enabled: true,
        updatedAt: "2026-11-23 10:45"
      },
      note: "门诊与住院卒中后吞咽复查常规使用。"
    },
    {
      id: "NS-0202",
      deptId: "dept-sysu3",
      deptName: "中山三院康复医学科",
      status: "active",
      station: "吞咽康复治疗室 02 号上位机",
      custodian: "许嘉豪",
      boundDate: "2026-03-04",
      lastSyncAt: "2026-11-22 16:48",
      firmware: "V1.0.4",
      transferMode: "数据线与存储卡双模",
      uploadCount: 19,
      wechatAuth: {
        subjectName: "邓瑞芳",
        phone: "13826410955",
        relation: "家属代管手机号",
        scope: "仅限查阅本人评估报告与恢复趋势（只读）",
        validity: "长期有效",
        enabled: true,
        updatedAt: "2026-11-22 16:52"
      },
      note: "咽期声音通道信噪比良好。"
    },
    {
      id: "NS-0204",
      deptId: "dept-sysu3",
      deptName: "中山三院康复医学科",
      status: "active",
      station: "吞咽康复治疗室 03 号上位机",
      custodian: "冯雅琳",
      boundDate: "2026-03-19",
      lastSyncAt: "2026-11-22 11:24",
      firmware: "V1.0.4",
      transferMode: "数据线与存储卡双模",
      uploadCount: 16,
      wechatAuth: {
        subjectName: "潘志成",
        phone: "13503076128",
        relation: "本人手机号",
        scope: "仅限查阅本人评估报告与恢复趋势（只读）",
        validity: "90 天内有效",
        enabled: true,
        updatedAt: "2026-11-22 11:30"
      },
      note: "每日下午集中通过数据线导入上位机。"
    },
    {
      id: "NS-0206",
      deptId: "dept-sysu3",
      deptName: "中山三院康复医学科",
      status: "active",
      station: "病房床旁评估推车 01",
      custodian: "唐子轩",
      boundDate: "2026-04-02",
      lastSyncAt: "2026-11-21 17:09",
      firmware: "V1.0.4",
      transferMode: "数据线与存储卡双模",
      uploadCount: 15,
      wechatAuth: {
        subjectName: "蔡玉珍",
        phone: "13928765410",
        relation: "家属代管手机号",
        scope: "仅限查阅本人评估报告与恢复趋势（只读）",
        validity: "长期有效",
        enabled: true,
        updatedAt: "2026-11-21 17:15"
      },
      note: "床旁存储卡采集模式，回工作站后做滤波识别。"
    },
    {
      id: "NS-0209",
      deptId: "dept-sysu3",
      deptName: "中山三院康复医学科",
      status: "active",
      station: "病房床旁评估推车 02",
      custodian: "谢敏仪",
      boundDate: "2026-04-16",
      lastSyncAt: "2026-11-20 14:52",
      firmware: "V1.0.4",
      transferMode: "数据线与存储卡双模",
      uploadCount: 13,
      wechatAuth: {
        subjectName: "罗广发",
        phone: "13660129847",
        relation: "本人手机号",
        scope: "仅限查阅本人评估报告与恢复趋势（只读）",
        validity: "长期有效",
        enabled: true,
        updatedAt: "2026-11-20 15:00"
      },
      note: "设备电池与四路同步时钟校准合格。"
    },
    {
      id: "NS-0301",
      deptId: "dept-gy2",
      deptName: "广医二院神经内科",
      status: "active",
      station: "神经内科吞咽筛查室 01 号上位机",
      custodian: "郑国强",
      boundDate: "2026-03-15",
      lastSyncAt: "2026-11-23 13:12",
      firmware: "V1.0.4",
      transferMode: "数据线与存储卡双模",
      uploadCount: 19,
      wechatAuth: {
        subjectName: "陈淑芬",
        phone: "13802937461",
        relation: "家属代管手机号",
        scope: "仅限查阅本人评估报告与恢复趋势（只读）",
        validity: "长期有效",
        enabled: true,
        updatedAt: "2026-11-23 13:12"
      },
      note: "11-23 有一份原始波形因科室网络波动中断，待上位机重传。"
    },
    {
      id: "NS-0303",
      deptId: "dept-gy2",
      deptName: "广医二院神经内科",
      status: "active",
      station: "神经内科吞咽筛查室 02 号上位机",
      custodian: "韩文博",
      boundDate: "2026-03-22",
      lastSyncAt: "2026-11-22 14:19",
      firmware: "V1.0.4",
      transferMode: "数据线与存储卡双模",
      uploadCount: 17,
      wechatAuth: {
        subjectName: "钟志强",
        phone: "13725408192",
        relation: "本人手机号",
        scope: "仅限查阅本人评估报告与恢复趋势（只读）",
        validity: "长期有效",
        enabled: true,
        updatedAt: "2026-11-22 14:25"
      },
      note: "急性卒中恢复期随访主力采集终端。"
    },
    {
      id: "NS-0305",
      deptId: "dept-gy2",
      deptName: "广医二院神经内科",
      status: "active",
      station: "神经功能床旁评估台 01",
      custodian: "叶静雯",
      boundDate: "2026-04-09",
      lastSyncAt: "2026-11-21 10:44",
      firmware: "V1.0.4",
      transferMode: "数据线与存储卡双模",
      uploadCount: 14,
      wechatAuth: {
        subjectName: "黎少芳",
        phone: "13580492316",
        relation: "本人手机号",
        scope: "仅限查阅本人评估报告与恢复趋势（只读）",
        validity: "90 天内有效",
        enabled: true,
        updatedAt: "2026-11-21 10:50"
      },
      note: "传感器固定带已更换新批次医用硅胶贴。"
    },
    {
      id: "NS-0308",
      deptId: "dept-gy2",
      deptName: "广医二院神经内科",
      status: "disabled",
      station: "设备维护登记架（返厂校准）",
      custodian: "郑国强",
      boundDate: "2026-03-28",
      lastSyncAt: "2026-10-29 16:10",
      firmware: "V1.0.2",
      transferMode: "数据线与存储卡双模",
      uploadCount: 0,
      wechatAuth: {
        subjectName: "无在绑受试者",
        phone: "",
        relation: "已停用冻结",
        scope: "仅限查阅本人评估报告与恢复趋势（只读）",
        validity: "暂停查阅",
        enabled: false,
        updatedAt: "2026-10-29 16:10"
      },
      note: "双路肌电扣式导联线接口松动，已登记停用返厂检修，历史归档不受影响。"
    },
    {
      id: "NS-0401",
      deptId: "dept-gdph",
      deptName: "省人民医院老年医学科",
      status: "active",
      station: "老年吞咽营养评估室 01 号上位机",
      custodian: "何婉仪",
      boundDate: "2026-04-01",
      lastSyncAt: "2026-11-23 09:58",
      firmware: "V1.0.4",
      transferMode: "数据线与存储卡双模",
      uploadCount: 15,
      wechatAuth: {
        subjectName: "吴炳坤",
        phone: "13902287415",
        relation: "家属代管手机号",
        scope: "仅限查阅本人评估报告与恢复趋势（只读）",
        validity: "长期有效",
        enabled: true,
        updatedAt: "2026-11-23 10:02"
      },
      note: "高龄受试者饮水试验常规评估终端。"
    },
    {
      id: "NS-0402",
      deptId: "dept-gdph",
      deptName: "省人民医院老年医学科",
      status: "active",
      station: "老年吞咽营养评估室 02 号上位机",
      custodian: "莫浩然",
      boundDate: "2026-04-12",
      lastSyncAt: "2026-11-22 15:06",
      firmware: "V1.0.4",
      transferMode: "数据线与存储卡双模",
      uploadCount: 12,
      wechatAuth: {
        subjectName: "麦淑贞",
        phone: "13824491087",
        relation: "本人手机号",
        scope: "仅限查阅本人评估报告与恢复趋势（只读）",
        validity: "长期有效",
        enabled: true,
        updatedAt: "2026-11-22 15:12"
      },
      note: "喉部起伏压电薄膜通道灵敏度核验正常。"
    },
    {
      id: "NS-0405",
      deptId: "dept-gdph",
      deptName: "省人民医院老年医学科",
      status: "active",
      station: "老年病房巡诊推车 01",
      custodian: "卢诗韵",
      boundDate: "2026-05-03",
      lastSyncAt: "2026-11-21 11:37",
      firmware: "V1.0.4",
      transferMode: "数据线与存储卡双模",
      uploadCount: 11,
      wechatAuth: {
        subjectName: "温兆祥",
        phone: "13632418096",
        relation: "家属代管手机号",
        scope: "仅限查阅本人评估报告与恢复趋势（只读）",
        validity: "长期有效",
        enabled: true,
        updatedAt: "2026-11-21 11:42"
      },
      note: "高龄住院患者床旁随访采集。"
    }
  ];

  var UPLOAD_TREND_14D = [
    { date: "11-10", fullDate: "2026-11-10", byDept: { "dept-scut": 6, "dept-sysu3": 5, "dept-gy2": 3, "dept-gdph": 2 } },
    { date: "11-11", fullDate: "2026-11-11", byDept: { "dept-scut": 8, "dept-sysu3": 6, "dept-gy2": 3, "dept-gdph": 3 } },
    { date: "11-12", fullDate: "2026-11-12", byDept: { "dept-scut": 7, "dept-sysu3": 5, "dept-gy2": 4, "dept-gdph": 2 } },
    { date: "11-13", fullDate: "2026-11-13", byDept: { "dept-scut": 9, "dept-sysu3": 7, "dept-gy2": 4, "dept-gdph": 3 } },
    { date: "11-14", fullDate: "2026-11-14", byDept: { "dept-scut": 5, "dept-sysu3": 4, "dept-gy2": 2, "dept-gdph": 2 } },
    { date: "11-15", fullDate: "2026-11-15", byDept: { "dept-scut": 4, "dept-sysu3": 3, "dept-gy2": 2, "dept-gdph": 1 } },
    { date: "11-16", fullDate: "2026-11-16", byDept: { "dept-scut": 8, "dept-sysu3": 6, "dept-gy2": 4, "dept-gdph": 3 } },
    { date: "11-17", fullDate: "2026-11-17", byDept: { "dept-scut": 10, "dept-sysu3": 7, "dept-gy2": 4, "dept-gdph": 3 } },
    { date: "11-18", fullDate: "2026-11-18", byDept: { "dept-scut": 9, "dept-sysu3": 6, "dept-gy2": 3, "dept-gdph": 3 } },
    { date: "11-19", fullDate: "2026-11-19", byDept: { "dept-scut": 11, "dept-sysu3": 8, "dept-gy2": 5, "dept-gdph": 4 } },
    { date: "11-20", fullDate: "2026-11-20", byDept: { "dept-scut": 8, "dept-sysu3": 7, "dept-gy2": 4, "dept-gdph": 3 } },
    { date: "11-21", fullDate: "2026-11-21", byDept: { "dept-scut": 7, "dept-sysu3": 5, "dept-gy2": 3, "dept-gdph": 2 } },
    { date: "11-22", fullDate: "2026-11-22", byDept: { "dept-scut": 11, "dept-sysu3": 8, "dept-gy2": 5, "dept-gdph": 4 } },
    { date: "11-23", fullDate: "2026-11-23", byDept: { "dept-scut": 9, "dept-sysu3": 7, "dept-gy2": 4, "dept-gdph": 3 } }
  ];

  var ROLE_BOUNDARIES = [
    {
      role: "平台系统管理员",
      countDesc: "2 位",
      allowedScope: "管理 4 个协作科室名录、登记与解除绑定采集设备、维护成员账号、查阅与导出全平台操作记录",
      boundary: "严禁修改任何评估指标数值，平台不设任何云端信号重算入口"
    },
    {
      role: "科室负责人",
      countDesc: "4 位（每科室 1 位）",
      allowedScope: "查看与导出本科室评估报告、下载本科室原始波形文件、修改本科室设备的微信只读查阅绑定手机号",
      boundary: "跨科室数据严格隔离，不可查看其他医院受试者记录，不可篡改已归档波形"
    },
    {
      role: "科室采集操作员",
      countDesc: "17 位",
      allowedScope: "在科室上位机完成滤波与识别后单向加密上传报告与原始波形，核对本科室 64 位校验码与重传状态",
      boundary: "仅限本科室日常上传与核对，不可解除设备绑定，不可批量导出全院成员名册"
    },
    {
      role: "微信查阅受试者",
      countDesc: "126 位（小程序端）",
      allowedScope: "凭已绑定的本人或家属手机号登录微信小程序，只读查阅本人历史评估报告与恢复趋势",
      boundary: "纯只读查阅本人报告，不可下载原始波形，不可触碰任何科室管理功能"
    }
  ];

  var MEMBERS = [
    { id: "MEM-01", name: "沈知行", deptId: "dept-scut", deptName: "华南理工康复实验室", role: "平台系统管理员", contact: "工号 20260101 / 13800130101", status: "正常在岗", joinedAt: "2026-02-10" },
    { id: "MEM-02", name: "周明远", deptId: "dept-scut", deptName: "华南理工康复实验室", role: "科室负责人", contact: "工号 20260102 / 13800130102", status: "正常在岗", joinedAt: "2026-02-10" },
    { id: "MEM-03", name: "林志远", deptId: "dept-scut", deptName: "华南理工康复实验室", role: "科室采集操作员", contact: "工号 20260103 / 13800130103", status: "正常在岗", joinedAt: "2026-02-18" },
    { id: "MEM-04", name: "苏晓彤", deptId: "dept-scut", deptName: "华南理工康复实验室", role: "科室采集操作员", contact: "工号 20260104 / 13800130104", status: "正常在岗", joinedAt: "2026-02-20" },
    { id: "MEM-05", name: "陈俊杰", deptId: "dept-scut", deptName: "华南理工康复实验室", role: "科室采集操作员", contact: "工号 20260105 / 13800130105", status: "正常在岗", joinedAt: "2026-03-02" },
    { id: "MEM-06", name: "赵雨晴", deptId: "dept-scut", deptName: "华南理工康复实验室", role: "科室采集操作员", contact: "工号 20260106 / 13800130106", status: "正常在岗", joinedAt: "2026-03-10" },
    { id: "MEM-07", name: "杨景灏", deptId: "dept-scut", deptName: "华南理工康复实验室", role: "科室采集操作员", contact: "工号 20260107 / 13800130107", status: "正常在岗", joinedAt: "2026-03-18" },
    { id: "MEM-08", name: "温子瑜", deptId: "dept-scut", deptName: "华南理工康复实验室", role: "科室采集操作员", contact: "工号 20260108 / 13800130108", status: "正常在岗", joinedAt: "2026-04-02" },

    { id: "MEM-09", name: "顾怀瑾", deptId: "dept-sysu3", deptName: "中山三院康复医学科", role: "平台系统管理员", contact: "工号 20260201 / 13922100201", status: "正常在岗", joinedAt: "2026-02-15" },
    { id: "MEM-10", name: "梁慧敏", deptId: "dept-sysu3", deptName: "中山三院康复医学科", role: "科室负责人", contact: "工号 20260202 / 13922100202", status: "正常在岗", joinedAt: "2026-02-28" },
    { id: "MEM-11", name: "许嘉豪", deptId: "dept-sysu3", deptName: "中山三院康复医学科", role: "科室采集操作员", contact: "工号 20260203 / 13922100203", status: "正常在岗", joinedAt: "2026-03-04" },
    { id: "MEM-12", name: "冯雅琳", deptId: "dept-sysu3", deptName: "中山三院康复医学科", role: "科室采集操作员", contact: "工号 20260204 / 13922100204", status: "正常在岗", joinedAt: "2026-03-19" },
    { id: "MEM-13", name: "唐子轩", deptId: "dept-sysu3", deptName: "中山三院康复医学科", role: "科室采集操作员", contact: "工号 20260205 / 13922100205", status: "正常在岗", joinedAt: "2026-04-02" },
    { id: "MEM-14", name: "谢敏仪", deptId: "dept-sysu3", deptName: "中山三院康复医学科", role: "科室采集操作员", contact: "工号 20260206 / 13922100206", status: "正常在岗", joinedAt: "2026-04-16" },

    { id: "MEM-15", name: "郑国强", deptId: "dept-gy2", deptName: "广医二院神经内科", role: "科室负责人", contact: "工号 20260301 / 13725400301", status: "正常在岗", joinedAt: "2026-03-12" },
    { id: "MEM-16", name: "韩文博", deptId: "dept-gy2", deptName: "广医二院神经内科", role: "科室采集操作员", contact: "工号 20260302 / 13725400302", status: "正常在岗", joinedAt: "2026-03-20" },
    { id: "MEM-17", name: "叶静雯", deptId: "dept-gy2", deptName: "广医二院神经内科", role: "科室采集操作员", contact: "工号 20260303 / 13725400303", status: "正常在岗", joinedAt: "2026-04-08" },
    { id: "MEM-18", name: "廖建辉", deptId: "dept-gy2", deptName: "广医二院神经内科", role: "科室采集操作员", contact: "工号 20260304 / 13725400304", status: "正常在岗", joinedAt: "2026-04-21" },
    { id: "MEM-19", name: "宋婉清", deptId: "dept-gy2", deptName: "广医二院神经内科", role: "科室采集操作员", contact: "工号 20260305 / 13725400305", status: "正常在岗", joinedAt: "2026-05-06" },

    { id: "MEM-20", name: "何婉仪", deptId: "dept-gdph", deptName: "省人民医院老年医学科", role: "科室负责人", contact: "工号 20260401 / 13632410401", status: "正常在岗", joinedAt: "2026-03-28" },
    { id: "MEM-21", name: "莫浩然", deptId: "dept-gdph", deptName: "省人民医院老年医学科", role: "科室采集操作员", contact: "工号 20260402 / 13632410402", status: "正常在岗", joinedAt: "2026-04-12" },
    { id: "MEM-22", name: "卢诗韵", deptId: "dept-gdph", deptName: "省人民医院老年医学科", role: "科室采集操作员", contact: "工号 20260403 / 13632410403", status: "正常在岗", joinedAt: "2026-05-03" },
    { id: "MEM-23", name: "袁启明", deptId: "dept-gdph", deptName: "省人民医院老年医学科", role: "科室采集操作员", contact: "工号 20260404 / 13632410404", status: "正常在岗", joinedAt: "2026-05-15" }
  ];

  var OPERATION_LOGS = [
    {
      id: "LOG-20261123-09",
      time: "2026-11-23 13:12",
      operator: "郑国强",
      role: "科室负责人",
      deptId: "dept-gy2",
      deptName: "广医二院神经内科",
      actionType: "上传",
      detail: "广医二院神经内科上位机上传陈淑芬原始波形 RAW-20261123-3D92 时在 6.4 MB 处连接中断，已标记待上位机重新上传，未入库残缺文件。"
    },
    {
      id: "LOG-20261123-08",
      time: "2026-11-23 11:05",
      operator: "苏晓彤",
      role: "科室采集操作员",
      deptId: "dept-scut",
      deptName: "华南理工康复实验室",
      actionType: "上传",
      detail: "由上位机上传刘佩兰评估报告（0.4 MB）与原始波形 RAW-20261123-6A42（12.8 MB），64 位校验码尾号 91e4 核对一致并完成归档。"
    },
    {
      id: "LOG-20261123-07",
      time: "2026-11-23 10:38",
      operator: "梁慧敏",
      role: "科室负责人",
      deptId: "dept-sysu3",
      deptName: "中山三院康复医学科",
      actionType: "上传",
      detail: "由上位机上传梁伯驹评估报告（0.4 MB）与原始波形 RAW-20261123-5C18（14.2 MB），64 位校验码尾号 4b20 核对一致。"
    },
    {
      id: "LOG-20261123-06",
      time: "2026-11-23 09:58",
      operator: "何婉仪",
      role: "科室负责人",
      deptId: "dept-gdph",
      deptName: "省人民医院老年医学科",
      actionType: "上传",
      detail: "由上位机上传吴炳坤评估报告（0.4 MB）与原始波形 RAW-20261123-7E09（13.6 MB），64 位校验码尾号 38a1 核对一致。"
    },
    {
      id: "LOG-20261122-05",
      time: "2026-11-22 16:52",
      operator: "许嘉豪",
      role: "科室采集操作员",
      deptId: "dept-sysu3",
      deptName: "中山三院康复医学科",
      actionType: "绑定",
      detail: "为设备 NS-0202 更新受试者邓瑞芳的微信只读查阅绑定手机号（13826410955），授权查阅本人报告与恢复趋势。"
    },
    {
      id: "LOG-20261122-04",
      time: "2026-11-22 09:18",
      operator: "林志远",
      role: "科室采集操作员",
      deptId: "dept-scut",
      deptName: "华南理工康复实验室",
      actionType: "绑定",
      detail: "为设备 NS-0108 确认受试者张建国的微信只读查阅绑定手机号（13800136812），仅开放本人评估报告只读访问。"
    },
    {
      id: "LOG-20261122-03",
      time: "2026-11-22 09:16",
      operator: "林志远",
      role: "科室采集操作员",
      deptId: "dept-scut",
      deptName: "华南理工康复实验室",
      actionType: "上传",
      detail: "由上位机上传张建国评估报告（0.4 MB）与原始波形 RAW-20261122-8F1A（11.2 MB，合计 11.6 MB），64 位校验码尾号 c409 逐位核对通过。"
    },
    {
      id: "LOG-20261121-02",
      time: "2026-11-21 17:30",
      operator: "周明远",
      role: "科室负责人",
      deptId: "dept-scut",
      deptName: "华南理工康复实验室",
      actionType: "下载",
      detail: "下载了张建国前次随访原始波形归档包用于科室线下复核，平台留存完整访问记录。"
    },
    {
      id: "LOG-20261120-01",
      time: "2026-11-20 18:05",
      operator: "沈知行",
      role: "平台系统管理员",
      deptId: "dept-scut",
      deptName: "华南理工康复实验室",
      actionType: "导出",
      detail: "导出了 4 个协作科室月度评估报告台账表格用于科研质控归档。"
    }
  ];

  function makeHex64(seedNum, forcedTail) {
    var hexChars = "0123456789abcdef";
    var s = (seedNum * 2654435761) >>> 0;
    var out = "";
    var i;
    for (i = 0; i < 64; i += 1) {
      s = (s ^ (s << 13)) >>> 0;
      s = (s ^ (s >>> 17)) >>> 0;
      s = (s ^ (s << 5)) >>> 0;
      out += hexChars.charAt((s + i * 7) % 16);
    }
    if (forcedTail && forcedTail.length === 4) {
      out = out.slice(0, 60) + forcedTail;
    }
    return out;
  }

  var CURATED_LEAD_RECORDS = [
    {
      reportId: "RPT-20261122-0108",
      rawId: "RAW-20261122-8F1A",
      subjectName: "张建国",
      gender: "男",
      age: 68,
      collectedAt: "2026-11-22 09:16",
      deptId: "dept-scut",
      deptName: "华南理工康复实验室",
      deviceId: "NS-0108",
      operator: "林志远",
      swallowCount: 5,
      avgDurationSec: 0.93,
      maxDurationSec: 1.18,
      muscleResponseSec: 0.41,
      residueSound: 0.74,
      status: "normal",
      reportSizeMB: 0.4,
      rawSizeMB: 11.2,
      checksum: "8f1a3c90b72d44e19a05c1187f62d3049c82e412d607b1935a84c20e719bc409",
      hasPowerCutMark: false,
      summaryNote: "共完成 5 次吞咽评估，平均每次吞咽用时 0.93 秒（正常 0.70–1.00 秒），最慢单次 1.18 秒（正常 0.70–1.20 秒），肌肉响应 0.41 秒（正常 0.25–0.45 秒），最高咽后残留水声 0.74（正常 0.00–0.80），各项指标均处于正常范围。"
    },
    {
      reportId: "RPT-20261123-0101",
      rawId: "RAW-20261123-6A42",
      subjectName: "刘佩兰",
      gender: "女",
      age: 64,
      collectedAt: "2026-11-23 11:05",
      deptId: "dept-scut",
      deptName: "华南理工康复实验室",
      deviceId: "NS-0101",
      operator: "苏晓彤",
      swallowCount: 6,
      avgDurationSec: 0.84,
      maxDurationSec: 0.99,
      muscleResponseSec: 0.34,
      residueSound: 0.38,
      status: "normal",
      reportSizeMB: 0.4,
      rawSizeMB: 12.8,
      checksum: makeHex64(1002, "91e4"),
      hasPowerCutMark: false,
      summaryNote: "6 次吞咽节律平稳，平均每次吞咽用时、最慢单次用时、肌肉响应及咽后残留水声四项指标均处于正常参考范围。"
    },
    {
      reportId: "RPT-20261123-0201",
      rawId: "RAW-20261123-5C18",
      subjectName: "梁伯驹",
      gender: "男",
      age: 72,
      collectedAt: "2026-11-23 10:38",
      deptId: "dept-sysu3",
      deptName: "中山三院康复医学科",
      deviceId: "NS-0201",
      operator: "梁慧敏",
      swallowCount: 5,
      avgDurationSec: 1.06,
      maxDurationSec: 1.29,
      muscleResponseSec: 0.48,
      residueSound: 0.84,
      status: "attention",
      reportSizeMB: 0.4,
      rawSizeMB: 14.2,
      checksum: makeHex64(2001, "4b20"),
      hasPowerCutMark: false,
      summaryNote: "卒中后恢复期随访，平均每次吞咽用时 1.06 秒且肌肉响应 0.48 秒偏慢，咽后残留水声 0.84 超出 0.80 正常上限，建议康复治疗师跟进吞咽协调训练。"
    },
    {
      reportId: "RPT-20261123-0401",
      rawId: "RAW-20261123-7E09",
      subjectName: "吴炳坤",
      gender: "男",
      age: 79,
      collectedAt: "2026-11-23 09:58",
      deptId: "dept-gdph",
      deptName: "省人民医院老年医学科",
      deviceId: "NS-0401",
      operator: "何婉仪",
      swallowCount: 4,
      avgDurationSec: 0.96,
      maxDurationSec: 1.16,
      muscleResponseSec: 0.42,
      residueSound: 0.86,
      status: "attention",
      reportSizeMB: 0.4,
      rawSizeMB: 13.6,
      checksum: makeHex64(4001, "38a1"),
      hasPowerCutMark: true,
      summaryNote: "高龄饮水评估，最高咽后残留水声 0.86 超出正常上限（0.80）；采集中途存储卡曾出现短暂断电续存标记，经上位机校验时间轴完整。"
    },
    {
      reportId: "RPT-20261122-0303",
      rawId: "RAW-20261122-2B77",
      subjectName: "钟志强",
      gender: "男",
      age: 66,
      collectedAt: "2026-11-22 14:19",
      deptId: "dept-gy2",
      deptName: "广医二院神经内科",
      deviceId: "NS-0303",
      operator: "韩文博",
      swallowCount: 5,
      avgDurationSec: 0.89,
      maxDurationSec: 1.04,
      muscleResponseSec: 0.37,
      residueSound: 0.44,
      status: "normal",
      reportSizeMB: 0.4,
      rawSizeMB: 11.8,
      checksum: makeHex64(3001, "7d12"),
      hasPowerCutMark: false,
      summaryNote: "5 次吞咽各项时间与声音残留指标均在正常参考范围内，较两周前复查稳步改善。"
    },
    {
      reportId: "RPT-20261122-0202",
      rawId: "RAW-20261122-9D30",
      subjectName: "邓瑞芳",
      gender: "女",
      age: 70,
      collectedAt: "2026-11-22 16:48",
      deptId: "dept-sysu3",
      deptName: "中山三院康复医学科",
      deviceId: "NS-0202",
      operator: "许嘉豪",
      swallowCount: 6,
      avgDurationSec: 0.88,
      maxDurationSec: 1.02,
      muscleResponseSec: 0.36,
      residueSound: 0.41,
      status: "normal",
      reportSizeMB: 0.4,
      rawSizeMB: 13.0,
      checksum: makeHex64(2002, "55c8"),
      hasPowerCutMark: false,
      summaryNote: "连续 6 次吞咽波形清晰，全部指标位于正常参考区间。"
    },
    {
      reportId: "RPT-20261122-0402",
      rawId: "RAW-20261122-4F61",
      subjectName: "麦淑贞",
      gender: "女",
      age: 75,
      collectedAt: "2026-11-22 15:06",
      deptId: "dept-gdph",
      deptName: "省人民医院老年医学科",
      deviceId: "NS-0402",
      operator: "莫浩然",
      swallowCount: 5,
      avgDurationSec: 0.91,
      maxDurationSec: 1.08,
      muscleResponseSec: 0.39,
      residueSound: 0.47,
      status: "normal",
      reportSizeMB: 0.4,
      rawSizeMB: 12.4,
      checksum: makeHex64(4002, "80f3"),
      hasPowerCutMark: false,
      summaryNote: "吞咽启动与喉部抬升用时均在正常参考范围，恢复情况稳定。"
    },
    {
      reportId: "RPT-20261121-0305",
      rawId: "RAW-20261121-1C54",
      subjectName: "黎少芳",
      gender: "女",
      age: 69,
      collectedAt: "2026-11-21 10:44",
      deptId: "dept-gy2",
      deptName: "广医二院神经内科",
      deviceId: "NS-0305",
      operator: "叶静雯",
      swallowCount: 4,
      avgDurationSec: 1.09,
      maxDurationSec: 1.32,
      muscleResponseSec: 0.49,
      residueSound: 0.85,
      status: "attention",
      reportSizeMB: 0.4,
      rawSizeMB: 15.4,
      checksum: makeHex64(3002, "62a7"),
      hasPowerCutMark: true,
      summaryNote: "4 次吞咽用时偏长且最高咽后残留水声 0.85 高于 0.80 正常上限，提示需关注误吸风险；存储卡含一次断电续存标记并已通过上位机完整性核验。"
    }
  ];

  var PENDING_REUPLOAD_RAW = {
    rawId: "RAW-20261123-3D92",
    reportId: "待重传完成后关联",
    subjectName: "陈淑芬",
    gender: "女",
    age: 71,
    collectedAt: "2026-11-23 13:12",
    deptId: "dept-gy2",
    deptName: "广医二院神经内科",
    deviceId: "NS-0301",
    operator: "郑国强",
    rawSizeMB: 6.4,
    expectedSizeMB: 14.8,
    reportSizeMB: 0.0,
    totalSizeMB: 6.4,
    status: "reupload_pending",
    hasPowerCutMark: false,
    expectedChecksum: makeHex64(9901, "a73d"),
    receivedChecksum: "",
    checksumTail: "a73d",
    note: "上位机单向上传至 6.4 MB（预计 14.8 MB）时科室局域网闪断，云端拒绝入库残缺波形，等待广医二院神经内科上位机勾选该记录重新上传。"
  };

  function buildClosedDataset() {
    var surnames = [
      "陈", "林", "黄", "张", "梁", "何", "郑", "谢", "冯", "罗",
      "邓", "叶", "苏", "潘", "蔡", "郭", "钟", "吴", "吕", "黎",
      "卢", "莫", "唐", "许", "袁", "韩", "廖", "宋", "温", "麦"
    ];
    var givenMale = [
      "志明", "国华", "建平", "文辉", "耀东", "广生", "志强", "永康", "德明", "伟成",
      "锦荣", "兆麟", "树森", "启华", "庆忠", "振华", "炳辉", "国良", "敬尧", "达明"
    ];
    var givenFemale = [
      "秀珍", "淑华", "玉兰", "丽芳", "慧珍", "月娥", "少英", "婉芳", "美玲", "佩珊",
      "桂芳", "碧云", "瑞珍", "素芬", "雪梅", "秋菊", "雅琴", "静怡", "惠敏", "翠兰"
    ];

    var deptDevicePools = {
      "dept-scut": ["NS-0108", "NS-0101", "NS-0103", "NS-0105"],
      "dept-sysu3": ["NS-0201", "NS-0202", "NS-0204", "NS-0206", "NS-0209"],
      "dept-gy2": ["NS-0301", "NS-0303", "NS-0305"],
      "dept-gdph": ["NS-0401", "NS-0402", "NS-0405"]
    };
    var deptOperators = {
      "dept-scut": ["林志远", "苏晓彤", "陈俊杰", "赵雨晴"],
      "dept-sysu3": ["梁慧敏", "许嘉豪", "冯雅琳", "唐子轩"],
      "dept-gy2": ["郑国强", "韩文博", "叶静雯", "廖建辉"],
      "dept-gdph": ["何婉仪", "莫浩然", "卢诗韵", "袁启明"]
    };

    var reports = [];
    var rawFiles = [];
    var i;

    for (i = 0; i < CURATED_LEAD_RECORDS.length; i += 1) {
      var c = CURATED_LEAD_RECORDS[i];
      var totalMB = Number((c.reportSizeMB + c.rawSizeMB).toFixed(1));
      var tail = c.checksum.slice(-4);
      reports.push({
        reportId: c.reportId,
        rawId: c.rawId,
        subjectName: c.subjectName,
        gender: c.gender,
        age: c.age,
        collectedAt: c.collectedAt,
        deptId: c.deptId,
        deptName: c.deptName,
        deviceId: c.deviceId,
        operator: c.operator,
        swallowCount: c.swallowCount,
        avgDurationSec: c.avgDurationSec,
        maxDurationSec: c.maxDurationSec,
        muscleResponseSec: c.muscleResponseSec,
        residueSound: c.residueSound,
        status: c.status,
        reportSizeMB: c.reportSizeMB,
        rawSizeMB: c.rawSizeMB,
        totalSizeMB: totalMB,
        checksum: c.checksum,
        checksumTail: tail,
        hasPowerCutMark: c.hasPowerCutMark,
        summaryNote: c.summaryNote
      });
    }

    var globalSeed = 100;
    var dIdx;
    for (dIdx = 0; dIdx < DEPARTMENTS.length; dIdx += 1) {
      var dept = DEPARTMENTS[dIdx];
      var existingDeptRecords = reports.filter(function (r) {
        return r.deptId === dept.id;
      });
      var existingAttention = existingDeptRecords.filter(function (r) {
        return r.status === "attention";
      }).length;
      var existingNormal = existingDeptRecords.filter(function (r) {
        return r.status === "normal";
      }).length;
      var existingPowerCut = existingDeptRecords.filter(function (r) {
        return r.hasPowerCutMark;
      }).length;
      var existingRawMB = existingDeptRecords.reduce(function (acc, r) {
        return acc + r.rawSizeMB;
      }, 0);

      var needAttention = dept.attentionCount - existingAttention;
      var needNormal = dept.normalCount - existingNormal;
      var needTotal = needAttention + needNormal;
      var needPowerCut = dept.powerCutMarkCount - existingPowerCut;
      var targetDeptRawMB = dept.rawStorageGB * 1000;
      var remainingRawMB = targetDeptRawMB - existingRawMB;

      var k;
      var deptGenerated = [];
      for (k = 0; k < needTotal; k += 1) {
        globalSeed += 1;
        var isAttention = k < needAttention;
        var hasCut = k < needPowerCut;
        var isMale = (globalSeed + k) % 2 === 0;
        var sName = surnames[(globalSeed * 3 + k) % surnames.length] +
          (isMale
            ? givenMale[(globalSeed + k * 5) % givenMale.length]
            : givenFemale[(globalSeed + k * 7) % givenFemale.length]);
        if (sName === "张建国") {
          sName = "张建平";
        }
        var age = 56 + ((globalSeed * 7 + k * 3) % 31);
        var month = 11;
        var day = 1 + ((needTotal - 1 - k) % 21);
        if (k > 60) {
          month = 10;
          day = 10 + (k % 19);
        }
        var hour = 8 + ((globalSeed + k) % 9);
        var minute = 5 + ((globalSeed * 11 + k * 7) % 52);
        var monthStr = month < 10 ? "0" + month : "" + month;
        var dayStr = day < 10 ? "0" + day : "" + day;
        var hourStr = hour < 10 ? "0" + hour : "" + hour;
        var minStr = minute < 10 ? "0" + minute : "" + minute;
        var collectedAt = "2026-" + monthStr + "-" + dayStr + " " + hourStr + ":" + minStr;

        var devPool = deptDevicePools[dept.id];
        var deviceId = devPool[(globalSeed + k) % devPool.length];
        var opPool = deptOperators[dept.id];
        var operator = opPool[(globalSeed + k) % opPool.length];
        var swallowCount = 4 + ((globalSeed + k) % 4);

        var avgDur;
        var maxDur;
        var muscleResp;
        var residue;
        var note;
        if (isAttention) {
          avgDur = Number((1.04 + ((k % 4) * 0.04)).toFixed(2));
          maxDur = Number((1.23 + ((k % 5) * 0.05)).toFixed(2));
          muscleResp = Number((0.47 + ((k % 3) * 0.03)).toFixed(2));
          residue = Number((0.82 + ((k % 4) * 0.04)).toFixed(2));
          note = "上位机识别提示单次吞咽耗时偏长且最高咽后残留水声高于 0.80 正常上限，建议临床随访复查。";
        } else {
          avgDur = Number((0.74 + ((k % 6) * 0.04)).toFixed(2));
          maxDur = Number((0.91 + ((k % 5) * 0.04)).toFixed(2));
          muscleResp = Number((0.28 + ((k % 5) * 0.03)).toFixed(2));
          residue = Number((0.24 + ((k % 7) * 0.04)).toFixed(2));
          note = "四项吞咽时间与声音残留指标均处于正常参考范围，吞咽协调性良好。";
        }
        if (hasCut) {
          note += "采集中途曾出现短暂断电续存标记，经上位机核对时钟连续无缺失。";
        }

        var checksum = makeHex64(5000 + globalSeed * 17 + k, null);
        var rawSuffix = checksum.slice(0, 4).toUpperCase();
        var seqStr = (100 + k) + "";
        var reportId = "RPT-2026" + monthStr + dayStr + "-" + (dIdx + 1) + seqStr;
        var rawId = "RAW-2026" + monthStr + dayStr + "-" + rawSuffix;

        deptGenerated.push({
          reportId: reportId,
          rawId: rawId,
          subjectName: sName,
          gender: isMale ? "男" : "女",
          age: age,
          collectedAt: collectedAt,
          deptId: dept.id,
          deptName: dept.name,
          deviceId: deviceId,
          operator: operator,
          swallowCount: swallowCount,
          avgDurationSec: avgDur,
          maxDurationSec: maxDur,
          muscleResponseSec: muscleResp,
          residueSound: residue,
          status: isAttention ? "attention" : "normal",
          reportSizeMB: 0.4,
          rawSizeMB: 0,
          totalSizeMB: 0,
          checksum: checksum,
          checksumTail: checksum.slice(-4),
          hasPowerCutMark: hasCut,
          summaryNote: note
        });
      }

      if (deptGenerated.length > 0) {
        var baseShare = Math.floor((remainingRawMB / deptGenerated.length) * 10) / 10;
        var allocated = 0;
        for (k = 0; k < deptGenerated.length; k += 1) {
          var sizeVal;
          if (k < deptGenerated.length - 1) {
            var jitter = ((k % 5) - 2) * 1.2;
            sizeVal = Number((baseShare + jitter).toFixed(1));
            if (sizeVal < 8.5) {
              sizeVal = 8.5;
            }
            allocated += sizeVal;
          } else {
            sizeVal = Number((remainingRawMB - allocated).toFixed(1));
          }
          deptGenerated[k].rawSizeMB = sizeVal;
          deptGenerated[k].totalSizeMB = Number((sizeVal + 0.4).toFixed(1));
          reports.push(deptGenerated[k]);
        }
      }
    }

    reports.sort(function (a, b) {
      if (a.reportId === "RPT-20261122-0108") return -1;
      if (b.reportId === "RPT-20261122-0108") return 1;
      if (a.collectedAt === b.collectedAt) return 0;
      return a.collectedAt > b.collectedAt ? -1 : 1;
    });

    for (i = 0; i < reports.length; i += 1) {
      var rep = reports[i];
      rawFiles.push({
        rawId: rep.rawId,
        reportId: rep.reportId,
        subjectName: rep.subjectName,
        gender: rep.gender,
        age: rep.age,
        collectedAt: rep.collectedAt,
        deptId: rep.deptId,
        deptName: rep.deptName,
        deviceId: rep.deviceId,
        operator: rep.operator,
        rawSizeMB: rep.rawSizeMB,
        expectedSizeMB: rep.rawSizeMB,
        reportSizeMB: rep.reportSizeMB,
        totalSizeMB: rep.totalSizeMB,
        status: "archived",
        hasPowerCutMark: rep.hasPowerCutMark,
        expectedChecksum: rep.checksum,
        receivedChecksum: rep.checksum,
        checksumTail: rep.checksumTail,
        note: rep.hasPowerCutMark
          ? "存储卡含一次断电续存标记，科室上位机已完成微秒时间轴核对，云端 64 位校验码逐位一致。"
          : "四通道微秒同步连续采集无中断，上位机生成值与云端落盘 64 位校验码逐位核对一致。"
      });
    }

    rawFiles.splice(1, 0, PENDING_REUPLOAD_RAW);

    return {
      departments: DEPARTMENTS,
      referenceRanges: REFERENCE_RANGES,
      devices: DEVICES,
      uploadTrend14d: UPLOAD_TREND_14D,
      roleBoundaries: ROLE_BOUNDARIES,
      members: MEMBERS,
      operationLogs: OPERATION_LOGS,
      reports: reports,
      rawFiles: rawFiles
    };
  }

  window.YanAnHuData = buildClosedDataset();
})();
