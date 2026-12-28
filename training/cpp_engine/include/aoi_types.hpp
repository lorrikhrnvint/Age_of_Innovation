#pragma once
// C++20 零堆分配位棋盘数据结构与静态常量定义（大创造时代：基础 + 官方强化包 + 过去与未来扩展）
#include <array>
#include <cstdint>
#include <cstring>
#include <type_traits>

namespace aoi {

constexpr int NUM_LAND = 81;
constexpr int NUM_RIVERS = 36;
constexpr int MAX_PLAYERS = 4; // Benchmark 锁定 4 人（数组固定 4 紧凑对齐缓存行）
constexpr int LAST_ROUND = 6;
constexpr int STARTING_VP = 20;
constexpr int SCHOLARS_TOTAL = 7;
constexpr int BRIDGES_TOTAL = 3;
constexpr int UNLOCKS_TOTAL = 9;
constexpr int CHRONO_TOTAL = 9;
constexpr int CHRONO_PENALTY = 5;
constexpr int COMPETENCY_SLOTS = 12;
constexpr int COMPETENCY_COPIES = 4;
constexpr int CITY_TILE_COPIES = 3;
constexpr int MAX_INNOVATIONS = 3;
constexpr int INNOVATION_COINS_NO_PALACE = 5;
constexpr int SCIENCE_MAX = 12;
constexpr int SCIENCE_KEY_THRESHOLD = 7;
constexpr int SCIENCE_INCOME_LEVEL = 9;
constexpr int CITY_MIN_BUILDINGS = 4;
constexpr int CITY_MIN_POWER = 7;
constexpr int MAX_BRIDGES = 20;
constexpr int MAX_CITIES = 24;
constexpr int MAX_PENDING = 32;

// ---------------- 81 位陆地格位掩码 ----------------
struct Bit81 {
    uint64_t lo = 0; // hex 0..63
    uint64_t hi = 0; // hex 64..80 (17 bits)

    static constexpr uint64_t HI_MASK = (1ULL << 17) - 1;

    static constexpr Bit81 single(int idx) noexcept {
        if (idx < 0 || idx >= NUM_LAND) return {0, 0};
        return idx < 64 ? Bit81{1ULL << idx, 0} : Bit81{0, 1ULL << (idx - 64)};
    }

    constexpr bool test(int idx) const noexcept {
        return idx < 64 ? ((lo >> idx) & 1ULL) != 0 : ((hi >> (idx - 64)) & 1ULL) != 0;
    }
    constexpr void set(int idx) noexcept {
        if (idx < 64) lo |= (1ULL << idx);
        else hi |= (1ULL << (idx - 64));
    }
    constexpr void reset(int idx) noexcept {
        if (idx < 64) lo &= ~(1ULL << idx);
        else hi &= ~(1ULL << (idx - 64));
    }
    constexpr bool any() const noexcept { return (lo | hi) != 0; }
    constexpr bool empty() const noexcept { return (lo | hi) == 0; }
    inline int count() const noexcept {
        return __builtin_popcountll(lo) + __builtin_popcountll(hi & HI_MASK);
    }
    inline int pop_lsb() noexcept {
        if (lo != 0) {
            int b = __builtin_ctzll(lo);
            lo &= (lo - 1);
            return b;
        }
        int b = __builtin_ctzll(hi);
        hi &= (hi - 1);
        return 64 + b;
    }

    constexpr Bit81 operator|(Bit81 o) const noexcept { return {lo | o.lo, hi | o.hi}; }
    constexpr Bit81 operator&(Bit81 o) const noexcept { return {lo & o.lo, hi & o.hi}; }
    constexpr Bit81 operator^(Bit81 o) const noexcept { return {lo ^ o.lo, (hi ^ o.hi) & HI_MASK}; }
    constexpr Bit81 operator~() const noexcept { return {~lo, (~hi) & HI_MASK}; }
    constexpr Bit81& operator|=(Bit81 o) noexcept { lo |= o.lo; hi |= o.hi; return *this; }
    constexpr Bit81& operator&=(Bit81 o) noexcept { lo &= o.lo; hi &= o.hi; return *this; }
    constexpr bool operator==(Bit81 o) const noexcept { return lo == o.lo && hi == o.hi; }
    constexpr bool operator!=(Bit81 o) const noexcept { return !(*this == o); }
};

// ---------------- 核心枚举（严格对应 @aoi/engine 洗牌与内容表顺序） ----------------

enum Terrain : uint8_t {
    TERR_DESERT = 0,
    TERR_PLAINS = 1,
    TERR_SWAMP = 2,
    TERR_LAKE = 3,
    TERR_FOREST = 4,
    TERR_MOUNTAIN = 5,
    TERR_WASTELAND = 6,
    NUM_TERRAINS = 7,
};

enum Discipline : uint8_t {
    DISC_BANKING = 0,
    DISC_LAW = 1,
    DISC_ENGINEERING = 2,
    DISC_MEDICINE = 3,
    NUM_DISCIPLINES = 4,
};

enum StructureType : uint8_t {
    STRUCT_NONE = 0,
    STRUCT_WORKSHOP = 1,
    STRUCT_GUILD = 2,
    STRUCT_SCHOOL = 3,
    STRUCT_PALACE = 4,
    STRUCT_UNIVERSITY = 5,
    STRUCT_TOWER = 6,
    STRUCT_MONUMENT = 7,
};

constexpr uint8_t STRUCT_FLAG_NEUTRAL = 1 << 0;
constexpr uint8_t STRUCT_FLAG_ANNEX   = 1 << 1;

// 顺序严格对齐 content/factions.ts: FACTION_IDS (0..11) + EXPANSION_FACTION_IDS (12..17)
enum FactionId : uint8_t {
    FAC_BLESSED = 0,
    FAC_FELINES = 1,
    FAC_GOBLINS = 2,
    FAC_ILLUSIONISTS = 3,
    FAC_INVENTORS = 4,
    FAC_LIZARDS = 5,
    FAC_MOLES = 6,
    FAC_MONKS = 7,
    FAC_NAVIGATORS = 8,
    FAC_OMAR = 9,
    FAC_PHILOSOPHERS = 10,
    FAC_PSYCHICS = 11,
    // 过去与未来扩展 6 派系
    FAC_ARISTOCRATS = 12,
    FAC_MECHAS = 13,
    FAC_URBANEERS = 14,
    FAC_RIVERGUARDS = 15,
    FAC_LIBELLAS = 16,
    FAC_FUTURISTS = 17,
    NUM_FACTIONS = 18,
};

// 顺序严格对齐 BONUS_TILE_IDS (0..9) + EXPANSION_BONUS_TILE_IDS (10..12)
enum BonusTileId : int8_t {
    BON_NONE = -1,
    BON_RIVER_WORKSHOP = 0,
    BON_SCHOLAR_SEND = 1,
    BON_GUILD_BUILD = 2,
    BON_BIG_BUILDINGS_PASS = 3,
    BON_SPADE_ACTION = 4,
    BON_BRIDGE_ACTION = 5,
    BON_LEVEL_ACTION = 6,
    BON_SCHOOLS_PASS = 7,
    BON_POWER4_COINS2 = 8,
    BON_COINS6 = 9,
    // 过去与未来扩展
    BON_TIME_TRAVEL = 10,
    BON_BRIDGE_PASS = 11,
    BON_WORKSHOP_PASS = 12,
    NUM_BONUSES = 13,
};

// 顺序严格对齐 COMPETENCY_IDS (0..11) + EXPANSION_COMPETENCY_IDS (12..16)
enum CompetencyId : uint8_t {
    COMP_INCOME_BOOK_POWER = 0,
    COMP_BONUS_TOOL_VP_COINS = 1,
    COMP_PASS_LOWEST_SCIENCE = 2,
    COMP_INCOME_TOOL_LEVEL = 3,
    COMP_BONUS_SPADES = 4,
    COMP_TOWER = 5,
    COMP_INCOME_VP_COINS = 6,
    COMP_PASS_CITY_VP = 7,
    COMP_BORDER_WORKSHOP_VP = 8,
    COMP_ACTION_POWER4 = 9,
    COMP_SCHOLAR_VP = 10,
    COMP_ANNEXES = 11,
    // 过去与未来扩展
    COMP_BOOK_UNLOCK = 12,
    COMP_TIME_TRAVEL_POWER_TOOL = 13,
    COMP_CITY_VP_BOOK = 14,
    COMP_SAILING_TOOL = 15,
    COMP_ACTION_GUILD_VP_COINS = 16,
    NUM_COMPETENCIES = 17,
};

// 顺序严格对齐 INNOVATION_IDS (0..17) + EXPANSION_INNOVATION_IDS (18..20)
enum InnovationId : uint8_t {
    INNOV_PALACE = 0,
    INNOV_COLLEGES = 1,
    INNOV_WORKSHOP = 2,
    INNOV_LIBRARIES = 3,
    INNOV_STEEL = 4,
    INNOV_SCHOOL = 5,
    INNOV_UNIVERSITY = 6,
    INNOV_MONUMENT = 7,
    INNOV_GUILD = 8,
    INNOV_DEUS_EX_MACHINA = 9,
    INNOV_TRADING_ROUTES = 10,
    INNOV_PROFESSORS = 11,
    INNOV_COMMUNICATIONS = 12,
    INNOV_ARCHITECTURE = 13,
    INNOV_STEAM_POWER = 14,
    INNOV_LEAGUE_OF_CITIES = 15,
    INNOV_SEWERAGE = 16,
    INNOV_CENSUS = 17,
    // 过去与未来扩展
    INNOV_PONTE_VECCHIO = 18,
    INNOV_METROPOLIS = 19,
    INNOV_CONSTITUTION = 20,
    NUM_INNOVATIONS = 21,
};

enum BookActionId : uint8_t {
    BA_POWER5 = 0,
    BA_LEVELS2 = 1,
    BA_COINS6 = 2,
    BA_FREE_GUILD = 3,
    BA_GUILD_VP = 4,
    BA_SPADE3 = 5,
    // 过去与未来扩展
    BA_SCHOLAR1 = 6,
    BA_WORKSHOP_VP = 7,
    BA_FREE_WORKSHOP = 8,
    NUM_BOOK_ACTIONS = 9,
};

enum PowerActionId : uint8_t {
    PA_BRIDGE = 0,
    PA_SCHOLAR = 1,
    PA_TOOLS2 = 2,
    PA_COINS7 = 3,
    PA_SPADE1 = 4,
    PA_SPADE2 = 5,
    NUM_POWER_ACTIONS = 6,
};

enum RoundScoreId : uint8_t {
    RS_WORKSHOP_LAW = 0,
    RS_WORKSHOP_BANKING = 1,
    RS_GUILD_LAW = 2,
    RS_GUILD_MEDICINE = 3,
    RS_SCHOOL_BANKING = 4,
    RS_BIG_MEDICINE = 5,
    RS_BIG_BANKING = 6,
    RS_SPADE_ENGINEERING = 7,
    RS_LEVEL_MEDICINE = 8,
    RS_CITY_ENGINEERING = 9,
    RS_TRACK_ENGINEERING = 10,
    RS_INNOVATION_LAW = 11,
    NUM_ROUND_SCORES = 12,
};

enum FinalRoundScoreId : uint8_t {
    FRS_GUILD = 0,
    FRS_BORDER_WORKSHOP = 1,
    FRS_SCHOOL = 2,
    FRS_WORKSHOP = 3,
    NUM_FINAL_SCORES = 4,
};

// 无船扩时的 8 种城市板块（0..6 基础 + 7 扩展 unlock，顺序与 ALL_CITY_TILE_IDS 过滤船扩后严格一致）
enum CityTileId : uint8_t {
    CT_TOOLS = 0,
    CT_SPADES = 1,
    CT_BOOKS = 2,
    CT_COINS = 3,
    CT_LEVELS = 4,
    CT_POWER = 5,
    CT_SCHOLAR = 6,
    CT_UNLOCK = 7,
    NUM_CITY_TILES = 8,
};

enum LibellasTileId : uint8_t {
    LIB_TOOL_UNLOCK = 0,
    LIB_TOOL_COINS = 1,
    LIB_SCHOLAR = 2,
    LIB_POWER_BRIDGE = 3,
    NUM_LIBELLAS_TILES = 4,
};

enum FuturistIncomeId : int8_t {
    FINC_NONE = -1,
    FINC_TOOLS = 0,
    FINC_BOOKS = 1,
    FINC_UNLOCK = 2,
};

enum FuturistProfit30 : int8_t {
    FP30_NONE = -1,
    FP30_COINS = 0,
    FP30_CHRONO = 1,
};

enum FuturistProfit40 : int8_t {
    FP40_NONE = -1,
    FP40_TOOLS = 0,
    FP40_LEVELS = 1,
};

enum ConversionId : uint8_t {
    CONV_POWER5_TO_SCHOLAR = 0,
    CONV_POWER5_TO_BOOK = 1,
    CONV_POWER3_TO_TOOL = 2,
    CONV_POWER1_TO_COIN = 3,
    CONV_SCHOLAR_TO_TOOL = 4,
    CONV_TOOL_TO_COIN = 5,
    CONV_BOOK_TO_COIN = 6,
    NUM_CONVERSIONS = 7,
};

enum SpecialSourceBit : uint8_t {
    SPEC_FACTION = 0,            // "faction"
    SPEC_BONUS_BASE = 1,         // 1..13 -> "bonus:<id>"
    SPEC_PALACE = 14,            // "palace:<activePalace>"
    SPEC_COMP_POWER4 = 15,       // "competency:actionPower4"
    SPEC_COMP_GUILD_VP = 16,     // "competency:actionGuildVpCoins"
    SPEC_INNOV_DEUS = 17,        // "innovation:deusExMachina"
    SPEC_INNOV_PROF = 18,        // "innovation:professors"
    NUM_SPECIAL_BITS = 19,
};

enum Phase : uint8_t {
    PHASE_SETUP = 0,
    PHASE_INCOME = 1,
    PHASE_ACTIONS = 2,
    PHASE_SCIENCE_BONUS = 3,
    PHASE_ENDED = 4,
};

enum SetupKind : uint8_t {
    SETUP_SETS = 0,
    SETUP_DRAFT_SNAKE = 1,
    SETUP_DRAFT_REVERSE_SNAKE = 2,
};

constexpr uint8_t FLAG_ENHANCED  = 1 << 0;
constexpr uint8_t FLAG_EXPANSION = 1 << 1;
constexpr uint8_t FLAG_DRAFT_ALL = 1 << 2;

enum DraftCategory : uint8_t {
    DCAT_PLANNING = 0,
    DCAT_FACTION = 1,
    DCAT_BONUS = 2,
    DCAT_PALACE = 3,
};

enum DecisionKind : uint8_t {
    DEC_NONE = 0,
    DEC_PICK_SET = 1,
    DEC_DRAFT_PICK = 2,
    DEC_FUTURIST_SETUP = 3,
    DEC_INITIAL_WORKSHOP = 4,
    DEC_LEECH = 5,
    DEC_SPADES = 6,
    DEC_BRIDGE = 7,
    DEC_SCIENCE_LEVELS = 8,
    DEC_SCIENCE_KEY = 9,
    DEC_BOOK_COLOR = 10,
    DEC_COMPETENCY = 11,
    DEC_PALACE_TILE = 12,
    DEC_CITY_TILE = 13,
    DEC_NEUTRAL_BUILDING = 14,
    DEC_PLACE_BUILDING = 15,
    DEC_CHRONO = 16,
    DEC_LIBELLAS_TILE = 17,
    DEC_UPGRADE_WORKSHOP = 18,
};

enum MoveKind : uint8_t {
    MV_CONVERT = 0,
    MV_SACRIFICE_POWER = 1,
    MV_UNLOCK = 2,
    MV_RIVER_CITY = 3,
    MV_TERRAFORM_BUILD = 4,
    MV_UPGRADE = 5,
    MV_ADVANCE_TRACK = 6,
    MV_SEND_SCHOLAR = 7,
    MV_POWER_ACTION = 8,
    MV_BOOK_ACTION = 9,
    MV_DEVELOP_INNOVATION = 10,
    MV_SPECIAL_ACTION = 11,
    MV_TOOL_BRIDGE = 12,
    MV_PLACE_ANNEX = 13,
    MV_PASS = 14,
    MV_END_TURN = 15,
    MV_DECIDE = 16,
};

// ---------------- 紧凑 16 字节定长指令 FastMove ----------------
constexpr uint8_t MVF_BUILD    = 1 << 0;
constexpr uint8_t MVF_FLIGHT   = 1 << 1;
constexpr uint8_t MVF_TUNNEL   = 1 << 2;
constexpr uint8_t MVF_OCCUPIED = 1 << 3;
constexpr uint8_t MVF_SKIP     = 1 << 4;
constexpr uint8_t MVF_ACCEPT   = 1 << 5;
constexpr uint8_t MVF_TO_HOME  = 1 << 6;
constexpr uint8_t MVF_HAS_HEX  = 1 << 7;

struct FastMove {
    MoveKind kind = MV_END_TURN;
    DecisionKind dec_kind = DEC_NONE;
    uint8_t flags = 0;
    uint8_t pending_idx = 0; // focusDecision 时指向 pending 队列中的下标
    int8_t a = -1;           // hex / track(0=sail,1=terr) / disc / powerId / bookId / specBit / convId / bonusId
    int8_t b = -1;           // hex2 / upgradeTo / scholarSpace(0..3,4=return) / draftCat / structure
    int8_t aux = 0;          // spades / times / draftItemId / palaceId / compId / cityTile / useSpades(0=auto)
    uint8_t books[4] = {0, 0, 0, 0}; // book payment or bookColor split or futurist [inc0, inc1, inc2, p30|(p40<<2)]
};
static_assert(sizeof(FastMove) <= 16, "FastMove must fit in 16 bytes");
static_assert(std::is_trivially_copyable_v<FastMove>, "FastMove must be trivially copyable");

// ---------------- 待决策队列项 FastDecision ----------------
struct FastDecision {
    DecisionKind kind = DEC_NONE;
    uint8_t seat = 0;
    uint8_t count = 0;       // spades / levels / bookColor.count / leech.power
    uint8_t aux = 0;         // leech.vpCost / discipline / structure / cityId+1
    int8_t first_hex = -1;   // spades.firstHex
    uint8_t dflags = 0;      // bit0=canBuild, bit1=flown, bit2=tunneled, bit3=freeWorkshop, bit4=neutral, bit5=begun, bit6=packStarted, bit7=isPassLevel
    uint8_t pack_part = 0;   // 0=none, 1=spades, 2=bridges, 3=books
    uint16_t group_id = 0;   // batchId or packSetId
    uint32_t options_mask = 0; // competency(17b) / palace(20b: bit(id-1)) / cityTile(8b) / pickSet(7b) / libellas(4b)
};

constexpr uint8_t DF_CAN_BUILD     = 1 << 0;
constexpr uint8_t DF_FLOWN         = 1 << 1;
constexpr uint8_t DF_TUNNELED      = 1 << 2;
constexpr uint8_t DF_FREE_WORKSHOP = 1 << 3;
constexpr uint8_t DF_NEUTRAL       = 1 << 4;
constexpr uint8_t DF_BEGUN         = 1 << 5;
constexpr uint8_t DF_PACK_STARTED  = 1 << 6;
constexpr uint8_t DF_IS_PASS_LEVEL = 1 << 7;

// ---------------- 桥、城、版图与玩家状态 ----------------
struct FastBridge {
    uint8_t owner = 0;
    uint8_t a = 0;
    uint8_t b = 0;
    uint8_t neutral = 0;
};

struct FastCity {
    uint8_t owner = 0;
    int8_t tile = -1;
    int8_t river_idx = -1; // -1 = 普通城市，0..35 = 宫殿 14 隔河城市占用的河流格
    Bit81 hex_mask{};
};

struct FastSetupSet {
    uint8_t planning = 0;
    uint8_t faction = 0;
    uint8_t bonus_tile = 0;
    int8_t taken_by = -1;
};

struct FastDraftPicks {
    int8_t planning = -1;
    int8_t faction = -1;
    int8_t bonus_tile = -1;
    int8_t palace_tile = 0; // 0 = null, 1..20
};

struct FastDraft {
    uint8_t planning[7] = {};
    uint8_t num_planning = 0;
    uint8_t faction[18] = {};
    uint8_t num_faction = 0;
    uint8_t bonus_tile[13] = {};
    uint8_t num_bonus = 0;
    uint8_t palace_tile[20] = {};
    uint8_t num_palace = 0;
    FastDraftPicks picks[MAX_PLAYERS] = {};
    uint8_t fac_pick_turn[MAX_PLAYERS] = {};
    uint8_t pal_pick_turn[MAX_PLAYERS] = {};
};

struct FastBonusOnBoard {
    uint8_t id = 0;
    uint8_t coins = 0;
};

struct FastInnovSpace {
    uint8_t tile = 0;
    uint8_t books[5] = {}; // banking, law, engineering, medicine, gray
    int8_t taken_by = -1;
};

struct FastBoard {
    FastSetupSet setup_sets[7] = {};
    uint8_t num_setup_sets = 0;
    bool has_draft = false;
    FastDraft draft{};
    uint8_t power_used_mask = 0;    // 6 bits
    uint8_t book_actions[3] = {};
    uint16_t book_used_mask = 0;    // 9 bits by BookActionId
    int8_t scholar_spaces[4][4] = {};
    int8_t level12[4] = {-1, -1, -1, -1};
    uint8_t round_scores[6] = {};
    uint8_t final_round_score = 0;
    FastBonusOnBoard bonus_tiles[13] = {};
    uint8_t num_bonus_tiles = 0;
    FastInnovSpace innov_display[12] = {};
    uint8_t num_innov_display = 0;
    uint8_t comp_grid[4][3] = {};
    uint8_t comp_left[NUM_COMPETENCIES] = {};
    uint8_t comp_out[5] = {};
    uint8_t num_comp_out = 0;
    uint8_t palaces_avail[8] = {};
    uint8_t num_palaces_avail = 0;
    uint8_t city_tiles_left[NUM_CITY_TILES] = {};
};

struct FastPlayer {
    uint8_t seat = 0;
    uint8_t faction = 0;
    uint8_t planning = 0;
    uint8_t home_terrain = 0;

    int16_t vp = STARTING_VP;
    int16_t coins = 0;
    int16_t tools = 0;
    uint8_t scholars = 0;
    uint8_t scholars_in_supply = SCHOLARS_TOTAL;
    uint8_t books[4] = {0, 0, 0, 0};
    uint8_t power[3] = {5, 7, 0};

    uint8_t bridges_left = BRIDGES_TOTAL;
    uint8_t sailing = 0;
    uint8_t terraforming = 0;
    uint8_t science[4] = {0, 0, 0, 0};
    uint8_t keys = 0;

    // 下标 1..5 对应 STRUCT_WORKSHOP..STRUCT_UNIVERSITY
    uint8_t buildings_left[6] = {0, 9, 4, 3, 1, 1};
    uint8_t palace_tile = 0; // 0 = null, 1..20
    uint8_t innovations[3] = {};
    uint8_t num_innovations = 0;
    uint8_t competencies[12] = {};
    uint8_t num_competencies = 0;
    uint8_t city_tiles[12] = {};
    uint8_t num_city_tiles = 0;
    int8_t bonus_tile = BON_NONE;

    uint32_t specials_used_mask = 0;
    uint8_t annexes = 0;
    uint8_t unlocks = 0;
    uint8_t libellas_mask = 0; // bits 0..3

    bool has_futurist = false;
    int8_t futurist_income[3] = {-1, -1, -1};
    int8_t futurist_p30 = FP30_NONE;
    int8_t futurist_p40 = FP40_NONE;

    bool passed = false;

    // 评测台零开销实时遥测字段
    uint8_t palace_build_round = 0;  // 0 = 未建，1..6 = 建成所在轮次
    uint8_t unlocks_used_cnt = 0;
    uint8_t unlocks_gained_cnt = 0;
    uint8_t chronos_placed_cnt = 0;
    uint8_t draft_pick_order_fac = 0; // 第几手拿的派系 (1..16)
    uint8_t draft_pick_order_pal = 0; // 第几手拿的宫殿 (1..16)
};

struct FastTurn {
    bool active = false;
    uint8_t seat = 0;
    bool main_done = false;
    bool unlock_used = false;
    uint8_t built_hexes[12] = {};
    uint8_t built_bridges[12] = {};
    uint8_t num_built = 0;
};

struct FinalBreakdown {
    int16_t total = 0;
    int16_t game = 0;
    int16_t area = 0;
    int16_t science = 0;
    int16_t resources = 0;
    int16_t chrono = 0; // <= 0
};

struct alignas(64) FastState {
    uint32_t rng = 0;
    uint32_t version = 0;
    uint16_t next_group_id = 1;
    uint8_t round = 0;
    Phase phase = PHASE_SETUP;
    uint8_t player_count = 4;
    SetupKind setup_kind = SETUP_DRAFT_REVERSE_SNAKE;
    uint8_t flags = FLAG_ENHANCED;
    bool players_ready = false;

    uint8_t turn_order[MAX_PLAYERS] = {0, 1, 2, 3};
    uint8_t next_order[MAX_PLAYERS] = {};
    uint8_t next_order_len = 0;

    // 81 陆地格紧凑数组 + 位掩码
    uint8_t terrain[NUM_LAND] = {};
    uint8_t struct_type[NUM_LAND] = {};
    int8_t struct_owner[NUM_LAND] = {};
    uint8_t struct_flags[NUM_LAND] = {};
    int8_t city_id[NUM_LAND] = {};
    int8_t chrono_owner[NUM_LAND] = {};

    Bit81 occ_mask{};
    Bit81 seat_struct[MAX_PLAYERS]{};
    Bit81 seat_chrono[MAX_PLAYERS]{};

    FastBridge bridges[MAX_BRIDGES] = {};
    uint8_t num_bridges = 0;

    FastCity cities[MAX_CITIES] = {};
    uint8_t num_cities = 0;

    FastBoard board{};
    FastPlayer players[MAX_PLAYERS]{};
    FastTurn turn{};

    FastDecision pending[MAX_PENDING] = {};
    uint8_t num_pending = 0;

    FinalBreakdown final_scores[MAX_PLAYERS] = {};
};

static_assert(std::is_trivially_copyable_v<FastState>, "FastState must remain 100% POD memcpy-clonable");

// ---------------- 静态地图拓扑预计算表 ----------------
struct TopoTables {
    bool initialized = false;
    char eng_id[NUM_LAND][5]{};
    char bga_id[NUM_LAND][5]{};
    char river_eng_id[NUM_RIVERS][5]{};
    uint8_t init_terrain[NUM_LAND]{};
    uint8_t lex_order[NUM_LAND]{}; // 按 eng_id ASCII 字典序排好的陆地格下标

    Bit81 riverside_mask{};
    Bit81 border_mask{};
    Bit81 adj_land[NUM_LAND]{};
    Bit81 sail_reach[5][NUM_LAND]{}; // 航行 0..4 级跨河可达陆地格（不含自身）
    Bit81 flight_mask[NUM_LAND]{};   // 1..3 步以内陆地格（不含自身）
    Bit81 tunnel_mask[NUM_LAND]{};   // 恰好 2 步且非 1 步陆地格
    Bit81 bridge_river_adj[NUM_LAND]{};    // 普通跨河建桥可达对岸陆地格
    Bit81 bridge_overland_adj[NUM_LAND]{}; // 鼹鼠跨陆地/河流建桥可达对岸陆地格
    Bit81 river_adj_land[NUM_RIVERS]{};    // 每个河流格紧邻的陆地格（供宫殿 14 隔河组城）

    // AoI-Value 坐标距离矩阵（与 encode.ts cellDistance 严格一致）
    uint8_t bga_cell_dist[NUM_LAND][NUM_LAND]{};
    uint8_t bga_sail_steps[NUM_LAND][NUM_LAND]{}; // 0..4, 不可达=99
    // 全图 (81 陆地 + 36 河流) 六边形最短步数与邻格计数（供 PlacementNet 特征 O(1) 查询）
    uint8_t full_graph_dist[NUM_LAND][NUM_LAND]{};
    uint8_t river_nb_cnt[NUM_LAND]{};
    uint8_t land_nb_cnt[NUM_LAND]{};
};

extern TopoTables G_TOPO;

} // namespace aoi
