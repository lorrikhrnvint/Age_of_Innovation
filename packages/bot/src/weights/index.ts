// 包里带的权重文件。按配置起名；哪天调的、评测结果写在文件的 note 里
import type { Weights } from "../evaluate/weights.js";
import officialEnhanced from "./officialEnhanced.json" with { type: "json" };

/** 主配置（强化包开、扩展关）的权重 */
export const OFFICIAL_ENHANCED: Weights = officialEnhanced as Weights;
