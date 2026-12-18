// 包里带的权重文件。按配置起名；哪天调的、评测结果写在文件的 note 里
import type { Weights } from "../evaluate/weights.js";
import officialEnhanced from "./officialEnhanced.json" with { type: "json" };
import officialEnhancedTuned from "./officialEnhancedTuned.json" with { type: "json" };

/** 主配置（强化包开、扩展关）的权重 */
export const OFFICIAL_ENHANCED: Weights = officialEnhanced as Weights;

/** 主配置调出来的权重（M9-7，CMA-ES 在手写权重上调的 30 个系数）。线上的 AI+ 用它 */
export const OFFICIAL_ENHANCED_TUNED: Weights = officialEnhancedTuned as Weights;
