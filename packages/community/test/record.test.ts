// 派系记录（M7-2）：指纹算法、编号、规整、校验。
import { describe, expect, it } from "vitest";
import { COMMUNITY_FACTION_ID } from "@aoi/engine/aoi";
import {
    ART_FILE, ART_KINDS, CATALOG, RECORD_LIMITS, artKind, artMime, canonicalJson, defaultParams, emptyRecord, normalizeRecord, recordId, sha256, sha256Bytes, validateRecord,
    type FactionRecord,
} from "../src/index.ts";

/** 一份什么都填了一点的合法记录 */
const sample = (): FactionRecord => ({
    v: 1,
    name: "沙漠商队",
    art: { board: `${"3f".repeat(32)}.webp`, avatar: { x: 0.55, y: 0.4 } },
    start: { coins: 2, tools: 1 },
    startScience: { banking: 1, law: 2 },
    scienceChoices: 1,
    startAnnexes: 1,
    setup: "tower",
    abilities: [
        { item: "perSpade", params: { gain: { coins: 2, power: 1 } } },
        { item: "city", params: { levels: 3, books: 1, power: 0, spadeAndWorkshop: false, freeGuild: false, schoolGuildVp: 0 } },
        { item: "swapTowerOnUniversity", params: {} },
    ],
    template: null,
});

describe("SHA-256", () => {
    it("标准测试向量（FIPS 180-4）", () => {
        expect(sha256("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
        expect(sha256("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
        expect(sha256("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq")).toBe("248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1");
        expect(sha256Bytes(new Uint8Array(1_000_000).fill(0x61))).toBe("cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0");
    });
    it("长度正好卡在补位边界上的（55、56、63、64、65 个字节）", () => {
        const of = (n: number) => sha256("a".repeat(n));
        expect(of(55)).toBe("9f4390f8d30c2dd92ec9f095b65e2b9ae9b0a925a5258e241c9f1e910f734318");
        expect(of(56)).toBe("b35439a4ac6f0948b6d6f9e3c6af0f5f590ce20f1bde7090ef7970686ec6738a");
        expect(of(64)).toBe("ffe054fe7ae0cb6dc65c3af9b61d5209f439851db43d0ba5997337df154668eb");
        expect(new Set([of(55), of(56), of(63), of(64), of(65)]).size).toBe(5);
    });
    it("中文按 UTF-8 算", () => {
        expect(sha256("熔岩族")).toBe(sha256Bytes(new TextEncoder().encode("熔岩族")));
        expect(sha256("熔岩族")).not.toBe(sha256("野牛族"));
    });
});

describe("编号", () => {
    it("写法是 u- 加 16 位十六进制，引擎的登记表认", () => {
        const id = recordId(sample());
        expect(id).toMatch(/^u-[0-9a-f]{16}$/);
        expect(COMMUNITY_FACTION_ID.test(id)).toBe(true);
    });
    it("同样的内容编号一样：字段顺序、能力顺序、写不写 0 都不影响", () => {
        const a = sample();
        const shuffled: FactionRecord = {
            template: null, abilities: [a.abilities[2], a.abilities[0], a.abilities[1]], setup: "tower", startAnnexes: 1, scienceChoices: 1,
            startScience: { law: 2, banking: 1, medicine: 0 }, start: { tools: 1, coins: 2, power: 0 }, art: { avatar: { y: 0.4, x: 0.55 }, board: a.art!.board }, name: "沙漠商队", v: 1,
        };
        expect(validateRecord(shuffled)).toEqual([]);
        expect(recordId(shuffled)).toBe(recordId(a));
        expect(JSON.stringify(normalizeRecord(shuffled))).toBe(JSON.stringify(normalizeRecord(a)));
    });
    it("改一点编号就变：名字、一个数、图、头像位置、多一项能力", () => {
        const base = recordId(sample());
        const variants: FactionRecord[] = [
            { ...sample(), name: "沙漠商队2" },
            { ...sample(), start: { coins: 3, tools: 1 } },
            { ...sample(), art: null },
            { ...sample(), art: { ...sample().art!, avatar: { x: 0.56, y: 0.4 } } },
            { ...sample(), abilities: [...sample().abilities, { item: "toolBridge", params: {} }] },
        ];
        const ids = variants.map(recordId);
        for (const [i, v] of variants.entries()) expect(validateRecord(v), String(i)).toEqual([]);
        expect(new Set([base, ...ids]).size).toBe(variants.length + 1);
    });
    it("头像位置只留 3 位小数：差一点点的算同一份", () => {
        const near = { ...sample(), art: { ...sample().art!, avatar: { x: 0.5500001, y: 0.4 } } };
        expect(recordId(near)).toBe(recordId(sample()));
    });
    it("固定样子的 JSON：字段按名字排序、没有空白、数组不动", () => {
        expect(canonicalJson({ b: 1, a: [3, { d: null, c: "x" }], e: undefined })).toBe('{"a":[3,{"c":"x","d":null}],"b":1}');
    });
    it("规整过的记录再规整一次不变，而且还是合法的", () => {
        const once = normalizeRecord(sample());
        expect(normalizeRecord(once)).toEqual(once);
        expect(validateRecord(once)).toEqual([]);
        expect(once.abilities.map((a) => a.item)).toEqual(["perSpade", "city", "swapTowerOnUniversity"]);
    });
});

describe("校验", () => {
    it("空的记录、样例、清单里每一项的默认参数（除了“至少要有一样效果”的）都合法", () => {
        expect(validateRecord(emptyRecord())).toEqual([]);
        expect(validateRecord(sample())).toEqual([]);
        expect(validateRecord({ ...emptyRecord(), abilities: [{ item: "tunnel", params: defaultParams(CATALOG.find((i) => i.key === "tunnel")!) }] })).toEqual([]);
    });
    const bad = (change: (r: Record<string, unknown>) => void): string[] => {
        const record = JSON.parse(JSON.stringify(sample())) as Record<string, unknown>;
        change(record);
        return validateRecord(record);
    };
    it("不是记录的东西", () => {
        for (const junk of [null, undefined, 3, "x", [], [sample()]]) expect(validateRecord(junk).length).toBeGreaterThan(0);
    });
    it("版本号、多出来的字段、模板", () => {
        expect(bad((r) => { r.v = 2; })).toEqual(["格式版本号要是 1"]);
        expect(bad((r) => { r.code = "alert(1)"; })).toEqual(["多了一项 code"]);
        expect(bad((r) => { r.template = { base: "c-lava" }; })).toEqual(["模板：这一版还不能用"]);
    });
    it("名字：空的、太长、带空格和换行", () => {
        expect(bad((r) => { r.name = ""; })).toEqual(["要起个名字"]);
        expect(bad((r) => { r.name = "   "; })).toEqual(["要起个名字"]);
        expect(bad((r) => { r.name = 5; })).toEqual(["要起个名字"]);
        expect(bad((r) => { r.name = " 商队"; })).toEqual(["名字前后不能有空格，中间不能换行"]);
        expect(bad((r) => { r.name = "商\n队"; })).toEqual(["名字前后不能有空格，中间不能换行"]);
        expect(bad((r) => { r.name = "一二三四五六七八九十十一二"; })).toEqual([`名字最多 ${RECORD_LIMITS.name} 个字`]);
        expect(bad((r) => { r.name = "一二三四五六七八九十十一"; })).toEqual([]);
        expect(bad((r) => { r.name = "🔥🔥🔥🔥🔥🔥🔥🔥🔥🔥🔥🔥"; })).toEqual([]); // 一个表情算一个字
    });
    it("图：文件名要是内容指纹加 .webp / .png / .jpg；头像位置在 0~1 之间", () => {
        expect(bad((r) => { r.art = null; })).toEqual([]);
        for (const ext of ["webp", "png", "jpg"]) expect(bad((r) => { (r.art as { board: string }).board = `${"3f".repeat(32)}.${ext}`; }), ext).toEqual([]);
        for (const board of ["a.webp", "../../etc/passwd", `${"3f".repeat(32)}.gif`, `${"3f".repeat(32)}.jpeg`, `${"3f".repeat(32)}.JPG`, `${"3F".repeat(32)}.webp`, `https://x/${"3f".repeat(32)}.webp`]) {
            expect(bad((r) => { (r.art as { board: string }).board = board; }), board).toEqual(["派系板图：格式不对"]);
        }
        expect(bad((r) => { (r.art as { avatar: unknown }).avatar = { x: 1.2, y: 0.4 }; })).toEqual(["派系板图：格式不对"]);
        expect(bad((r) => { (r.art as { avatar: unknown }).avatar = { x: "0.5", y: 0.4 }; })).toEqual(["派系板图：格式不对"]);
        expect(bad((r) => { (r.art as Record<string, unknown>).url = "x"; })).toEqual(["派系板图：格式不对"]);
    });
    it("认图的格式：看文件头，不看文件名；webp、png、jpg 以外的认不出来", () => {
        const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
        const webp = Uint8Array.from([..."RIFF"].map((c) => c.charCodeAt(0)).concat([4, 0, 0, 0], [..."WEBP"].map((c) => c.charCodeAt(0)), [9, 9]));
        expect(artKind(png)).toBe("png");
        expect(artKind(webp)).toBe("webp");
        // jpg 的文件头是 FF D8 FF，第 4 个字节各家不一样：相机、手机（Exif）是 E1，一般的（JFIF）是 E0，还有 DB、EE
        for (const fourth of [0xe0, 0xe1, 0xdb, 0xee]) expect(artKind(Uint8Array.from([0xff, 0xd8, 0xff, fourth, 0, 0x10])), String(fourth)).toBe("jpg");
        expect(artKind(Uint8Array.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0, 0, 0, 0, 0, 0]))).toBeNull(); // GIF
        expect(artKind(new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'/>"))).toBeNull();
        expect(artKind(new Uint8Array(0))).toBeNull();
        expect(artKind(png.slice(0, 4))).toBeNull();
        expect(artKind(Uint8Array.from([0xff, 0xd8]))).toBeNull();
        // 认出来的格式都有对应的类型，文件名规则也都认
        for (const kind of Object.keys(ART_KINDS)) expect(ART_FILE.test(`${"3f".repeat(32)}.${kind}`), kind).toBe(true);
        expect(artMime(`${"3f".repeat(32)}.jpg`)).toBe("image/jpeg");
        expect(artMime(`${"3f".repeat(32)}.png`)).toBe("image/png");
        expect(artMime(`${"3f".repeat(32)}.webp`)).toBe("image/webp");
    });
    it("开局：资源越界、不能填的资源、学科、任选次数、附楼、变体", () => {
        expect(bad((r) => { r.start = { coins: 11 }; })).toEqual(["开局另外多拿：金币要填 0~10 的整数"]);
        expect(bad((r) => { r.start = { coins: -1 }; })).toEqual(["开局另外多拿：金币要填 0~10 的整数"]);
        expect(bad((r) => { r.start = { coins: 1.5 }; })).toEqual(["开局另外多拿：金币要填 0~10 的整数"]);
        expect(bad((r) => { r.start = { vp: 5 }; })).toEqual(["开局另外多拿：不能填“分数”"]);
        expect(bad((r) => { r.start = { spades: 1 }; })).toEqual(["开局另外多拿：不能填“spades”"]);
        expect(bad((r) => { r.start = [1]; })).toEqual(["开局另外多拿：格式不对"]);
        expect(bad((r) => { r.startScience = { banking: 6 }; })).toEqual(["开局学科等级要填 0~5 的整数"]);
        expect(bad((r) => { r.startScience = { magic: 1 }; })).toEqual(["开局学科等级：没有“magic”这门学科"]);
        expect(bad((r) => { r.scienceChoices = 5; })).toEqual(["开局任选学科要填 0~4 的整数"]);
        expect(bad((r) => { r.startAnnexes = 4; })).toEqual(["开局附楼要填 0~3 的整数"]);
        expect(bad((r) => { r.setup = "temple"; r.abilities = []; })).toEqual(["开局变体：没有这一种"]);
    });
    it("能力：不认识的项、选了两次、多出来的参数、参数越界", () => {
        expect(bad((r) => { r.abilities = [{ item: "flight", params: {} }]; })).toEqual(["能力：清单里没有“flight”这一项"]);
        expect(bad((r) => { r.abilities = [{ item: "libellas", params: {} }]; })).toEqual(["能力：清单里没有“libellas”这一项"]);
        expect(bad((r) => { r.abilities = [{ item: "toolBridge", params: {} }, { item: "toolBridge", params: {} }]; })).toEqual(["能力“主行动：付 1 工具建一座桥，桥可以跨过陆地格”选了两次"]);
        expect(bad((r) => { r.abilities = [{ item: "toolBridge", params: { free: true } }]; })[0]).toContain("多了一个参数 free");
        expect(bad((r) => { r.abilities = [{ item: "toolBridge" }]; })).toEqual(["能力：格式不对"]);
        expect(bad((r) => { r.abilities = "all"; })).toEqual(["能力：格式不对"]);
        expect(bad((r) => { r.abilities = [{ item: "scienceBonusLevels", params: { levels: 7 } }]; })[0]).toContain("要填 1~6 的整数");
        expect(bad((r) => { r.abilities = [{ item: "scienceBonusLevels", params: {} }]; })[0]).toContain("要填 1~6 的整数");
        expect(bad((r) => { r.abilities = [{ item: "income", params: { gain: { coins: 9 } } }]; })[0]).toContain("金币要填 0~8 的整数");
        expect(bad((r) => { r.abilities = [{ item: "income", params: { gain: {} } }]; })[0]).toContain("至少要得到一样东西");
        expect(bad((r) => { r.abilities = [{ item: "powerAction", params: { discount: 1, vp: [1, 2, 3], anyOccupied: false } }]; })[0]).toContain("2、3、4、5 人局各填一个");
        expect(bad((r) => { r.abilities = [{ item: "powerAction", params: { discount: 1, vp: [1, 2, 3, 7], anyOccupied: false } }]; })[0]).toContain("0~6 的整数");
        expect(bad((r) => { r.abilities = [{ item: "powerAction", params: { discount: 1, vp: [0, 0, 0, 0], anyOccupied: "yes" } }]; })[0]).toContain("要选是或否");
    });
    it("能力之间的要求：至少一样效果；学校降行会要先能升行会；塔楼对调要有塔楼", () => {
        const city = { levels: 0, books: 0, power: 0, spadeAndWorkshop: false, freeGuild: false, schoolGuildVp: 0 };
        expect(bad((r) => { r.abilities = [{ item: "city", params: city }]; })[0]).toContain("至少要有一样效果");
        expect(bad((r) => { r.abilities = [{ item: "city", params: { ...city, schoolGuildVp: 1 } }]; })[0]).toContain("要先勾上后者");
        expect(bad((r) => { r.abilities = [{ item: "city", params: { ...city, freeGuild: true, schoolGuildVp: 1 } }]; })).toEqual([]);
        expect(bad((r) => { r.setup = null; })[0]).toContain("要先把开局变体选成");
        expect(bad((r) => { r.abilities = [{ item: "bookAction", params: { vp: 0, levels: 0, perBook: true } }]; })[0]).toContain("至少要有一样效果");
    });
    it("“派系特殊行动”只有一个位置", () => {
        const special = { item: "special", params: { gain: { power: 5 }, freeAction: true } };
        const occupied = { item: "occupiedActions", params: {} };
        const power = (anyOccupied: boolean) => ({ item: "powerAction", params: { discount: 1, vp: [2, 2, 2, 2], anyOccupied } });
        expect(bad((r) => { r.abilities = [special, power(false)]; })).toEqual([]);
        expect(bad((r) => { r.abilities = [occupied, power(false)]; })).toEqual([]);
        for (const pair of [[special, occupied], [special, power(true)], [occupied, power(true)]]) {
            expect(bad((r) => { r.abilities = pair; })[0]).toContain("只有一个位置");
        }
    });
    it("合法的记录撑不到大小上限（上限只是防着以后清单变大）", () => {
        // 把所有没有参数的项都选上，也远小于 8 KB。单独选就不合法的（比如缺塔楼）不选；
        // “派系特殊行动”只有一个位置，占它的只选第一项（投稿的特殊行动多半没有参数，原来全选上就挂了，12-18 改）
        const items = CATALOG.filter((i) => i.params.length === 0 && validateRecord({ ...emptyRecord(), abilities: [{ item: i.key, params: {} }] }).length === 0);
        const slot = items.filter((i) => i.usesSpecial?.({}) === true);
        const big = { ...emptyRecord(), abilities: items.filter((i) => !slot.includes(i) || i === slot[0]).map((i) => ({ item: i.key, params: {} })) };
        // 只防着上面筛得一项都不剩（现在选上 8 项）
        expect(big.abilities.length).toBeGreaterThan(5);
        expect(validateRecord(big)).toEqual([]);
        expect(new TextEncoder().encode(JSON.stringify(big)).length).toBeLessThan(RECORD_LIMITS.bytes);
    });
});
