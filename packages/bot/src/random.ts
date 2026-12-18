// 评测和电脑用的随机数：同一串"名字"永远得到同一串随机数，出了问题能重现。
// 和引擎里的 rng 分开：引擎的随机数管洗牌、抽板块，这里的只管"电脑挑哪一条"。

/**
 * 把一串名字变成一个 32 位的数。名字里的每一段用 | 隔开。
 * 先 FNV-1a，再用 MurmurHash3 的收尾（fmix32）打散一遍：只差最后一个字的两串名字（"…|game|0|1"、"…|game|1|1"），
 * 光用 FNV-1a 得到的数挨得太近，打散以后才像互不相干的两串随机数
 */
export function hashSeed(...parts: (string | number)[]): number {
    const text = parts.join("|");
    let h = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) {
        h ^= text.charCodeAt(i);
        h = Math.imul(h, 0x01000193) >>> 0;
    }
    h ^= h >>> 16;
    h = Math.imul(h, 0x85ebca6b);
    h ^= h >>> 13;
    h = Math.imul(h, 0xc2b2ae35);
    h ^= h >>> 16;
    return h >>> 0;
}

/** 从一个数开始的一串随机数，每次给 [0, 1) 里的一个。和 random.test.ts 里的那个是同一个算法 */
export function randomFrom(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/** 按名字取一串随机数：streamFor(种子, "setup")、streamFor(种子, "game", 0, 座位) …… */
export function streamFor(...parts: (string | number)[]): () => number {
    return randomFrom(hashSeed(...parts));
}
