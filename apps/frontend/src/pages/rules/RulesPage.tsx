import "./rules.css";
import { useEffect, useRef, useState } from "react";
import { Shell } from "../../app/Shell.tsx";
import { href, navigate } from "../../app/router.ts";

/** 一本规则书：tools/assets/make_rule_pages.py 把 PDF 每页转成图片，写进 game-assets/rules/books.json */
interface RuleBook {
    id: string;
    title: string;
    note: string;
    pages: number;
    /** 每页图片的宽高：图片还没读好时先按它占好位置，跳到后面某一页时不会跑偏 */
    sizes?: [number, number][];
}

const BASE = "/game-assets/rules";
const pageImg = (book: RuleBook, n: number) => `${BASE}/${book.id}/${String(n).padStart(2, "0")}.jpg`;

/** books.json 只读一次，换页签不用再读 */
let cached: Promise<RuleBook[]> | null = null;
function loadBooks(): Promise<RuleBook[]> {
    cached ??= fetch(`${BASE}/books.json`, { cache: "no-cache" }).then((r) => {
        if (!r.ok) throw new Error(String(r.status));
        return r.json() as Promise<RuleBook[]>;
    });
    cached.catch(() => { cached = null; });
    return cached;
}

/**
 * #/rules/书/页：规则速查。上面是几本规则书的页签，左边是页码，右边一页一页往下排。
 * 现在放的是官方规则书原样的扫描页；以后可以在这里加按阶段整理的速查表
 */
export function RulesPage({ book: bookId, page }: { book: string | null; page: number | null }) {
    const [books, setBooks] = useState<RuleBook[] | null>(null);
    const [failed, setFailed] = useState(false);

    useEffect(() => {
        loadBooks().then(setBooks, () => setFailed(true));
    }, []);

    if (failed || (books && books.length === 0)) {
        return (
            <Shell>
                <section className="ui-panel empty-page">
                    <h1>还没有规则书的图片</h1>
                    <p className="muted">在仓库根目录运行 <code>python3 tools/assets/make_rule_pages.py</code>，把 素材/规则 里的 PDF 转成图片，再刷新这一页。</p>
                </section>
            </Shell>
        );
    }
    if (!books) return <Shell><p className="muted rules-loading">正在读规则书……</p></Shell>;

    const book = books.find((b) => b.id === bookId) ?? books[0];
    return <BookView key={book.id} books={books} book={book} page={page} />;
}

function BookView({ books, book, page }: { books: RuleBook[]; book: RuleBook; page: number | null }) {
    const [current, setCurrent] = useState(page ?? 1);
    const pageRefs = useRef<(HTMLElement | null)[]>([]);
    const numbers = Array.from({ length: book.pages }, (_, i) => i + 1);

    // 网址里带了页码（点了左边的页码、或者别人分享的链接）：滚到那一页
    useEffect(() => {
        if (page === null) {
            window.scrollTo({ top: 0 });
            return;
        }
        pageRefs.current[page - 1]?.scrollIntoView({ block: "start" });
        setCurrent(page);
    }, [page]);

    // 往下翻的时候，左边高亮现在看到的这一页（不改网址，免得"后退"记录里全是页码）
    useEffect(() => {
        const seen = new Map<number, number>();
        const observer = new IntersectionObserver((entries) => {
            for (const e of entries) seen.set(Number((e.target as HTMLElement).dataset.page), e.intersectionRatio);
            let best = 0;
            let bestRatio = 0;
            for (const [n, ratio] of seen) {
                if (ratio > bestRatio) { best = n; bestRatio = ratio; }
            }
            if (best > 0) setCurrent(best);
        }, { threshold: [0, 0.25, 0.5, 0.75, 1] });
        for (const el of pageRefs.current) if (el) observer.observe(el);
        return () => observer.disconnect();
    }, [book.id]);

    const goPage = (n: number) => navigate({ name: "rules", book: book.id, page: n }, true);

    return (
        <Shell>
            <div className="rules">
                <header className="rules-head">
                    <span className="ui-kicker">规则速查</span>
                    <h1>{book.title}<small>{book.note} · {book.pages} 页</small></h1>
                </header>

                <nav className="rules-tabs" aria-label="规则书">
                    {books.map((b) => (
                        <a key={b.id} href={href({ name: "rules", book: b.id, page: null })} className={b.id === book.id ? "rules-tab on" : "rules-tab"}>
                            {b.title}<em>{b.pages} 页</em>
                        </a>
                    ))}
                </nav>

                <div className="rules-body">
                    <nav className="rules-pages" aria-label="页码">
                        {numbers.map((n) => (
                            <button
                                key={n} type="button" className={n === current ? "on" : undefined}
                                aria-current={n === current ? "page" : undefined} onClick={() => goPage(n)}
                            >
                                {n}
                            </button>
                        ))}
                    </nav>
                    <div className="rules-sheets">
                        {numbers.map((n) => (
                            <figure key={n} className="rules-sheet" data-page={n} ref={(el) => { pageRefs.current[n - 1] = el; }}>
                                <img
                                    src={pageImg(book, n)} alt={`${book.title} 第 ${n} 页`} loading={n <= 2 ? "eager" : "lazy"} draggable={false}
                                    width={book.sizes?.[n - 1]?.[0] ?? 1400} height={book.sizes?.[n - 1]?.[1] ?? 1980}
                                />
                                <figcaption>
                                    <span>第 {n} / {book.pages} 页</span>
                                    <a href={pageImg(book, n)} target="_blank" rel="noreferrer">看原图 ↗</a>
                                </figcaption>
                            </figure>
                        ))}
                    </div>
                </div>
            </div>
        </Shell>
    );
}
