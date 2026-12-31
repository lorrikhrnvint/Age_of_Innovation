// 这个文件是 scripts/gen-index.mjs 生成的，不要手改。加了、删了能力文件以后跑 npm run gen。
// 引用这个文件，这个目录里的能力就登记进能力清单了（src/index.ts 引用了它）。
import { KIT, type AbilityFile, type Kit } from "./kit.js";
import { registerAbility } from "./register.js";
import bookColorGain from "./bookColorGain.js";
import bountyHunter from "./bountyHunter.js";
import butterflyElf from "./butterflyElf.js";
import cityTileWorkshop from "./cityTileWorkshop.js";
import divinerSeer from "./divinerSeer.js";
import doubleBuilder from "./doubleBuilder.js";
import empress from "./empress.js";
import explorer from "./explorer.js";
import geologist from "./geologist.js";
import ghost from "./ghost.js";
import godOfContract from "./godOfContract.js";
import godOfGold from "./godOfGold.js";
import gojoBlue from "./gojoBlue.js";
import gojoInfiniteVoid from "./gojoInfiniteVoid.js";
import gojoLimitless from "./gojoLimitless.js";
import gojoPurple from "./gojoPurple.js";
import gojoRed from "./gojoRed.js";
import gojoSixEyes from "./gojoSixEyes.js";
import houseOfWisdom from "./houseOfWisdom.js";
import magicianIncome from "./magicianIncome.js";
import magicianLevel from "./magicianLevel.js";
import mechanic from "./mechanic.js";
import merfolk from "./merfolk.js";
import monk from "./monk.js";
import myAnastasyaGift from "./myAnastasyaGift.js";
import myAnnexGift from "./myAnnexGift.js";
import myAnnexGiftfree from "./myAnnexGiftfree.js";
import myDemonClan from "./myDemonClan.js";
import myFlexSwap from "./myFlexSwap.js";
import myFreeGuild from "./myFreeGuild.js";
import myHomeWorkshop from "./myHomeWorkshop.js";
import myMadScienceTracks from "./myMadScienceTracks.js";
import myMadScientist from "./myMadScientist.js";
import myOperaShow from "./myOperaShow.js";
import myOperaShowTime from "./myOperaShowTime.js";
import mySchoolToWorkshop from "./mySchoolToWorkshop.js";
import myUniversityIncome from "./myUniversityIncome.js";
import myWaterCity from "./myWaterCity.js";
import naturalist from "./naturalist.js";
import octopus from "./octopus.js";
import panda from "./panda.js";
import scholarExtra from "./scholarExtra.js";
import scienceDropPower from "./scienceDropPower.js";
import scienceIncomeNow from "./scienceIncomeNow.js";
import scienceShift from "./scienceShift.js";
import scienceSwap from "./scienceSwap.js";
import scienceTrade from "./scienceTrade.js";
import shapeshifter from "./shapeshifter.js";
import sheriff from "./sheriff.js";
import spadesByScience from "./spadesByScience.js";
import splitBuilding from "./splitBuilding.js";
import stackWorkshop from "./stackWorkshop.js";
import theologian from "./theologian.js";
import timeOfficial from "./timeOfficial.js";
import timeWalker from "./timeWalker.js";
import treasureVault from "./treasureVault.js";
import twinElf from "./twinElf.js";
import waterfolk from "./waterfolk.js";
import witchBoard from "./witchBoard.js";

/**
 * 能力文件 export default 的那个函数。文件是 JS，有的没写类型注释（投稿的多半没写），推出来的类型对不上，这里一律当成这个类型。
 * 交出来的东西对不对，下面 registerAbility 运行时会查
 */
type AbilityFactory = (kit: Kit) => AbilityFile;
const FACTORIES = [bookColorGain, bountyHunter, butterflyElf, cityTileWorkshop, divinerSeer, doubleBuilder, empress, explorer, geologist, ghost, godOfContract, godOfGold, gojoBlue, gojoInfiniteVoid, gojoLimitless, gojoPurple, gojoRed, gojoSixEyes, houseOfWisdom, magicianIncome, magicianLevel, mechanic, merfolk, monk, myAnastasyaGift, myAnnexGift, myAnnexGiftfree, myDemonClan, myFlexSwap, myFreeGuild, myHomeWorkshop, myMadScienceTracks, myMadScientist, myOperaShow, myOperaShowTime, mySchoolToWorkshop, myUniversityIncome, myWaterCity, naturalist, octopus, panda, scholarExtra, scienceDropPower, scienceIncomeNow, scienceShift, scienceSwap, scienceTrade, shapeshifter, sheriff, spadesByScience, splitBuilding, stackWorkshop, theologian, timeOfficial, timeWalker, treasureVault, twinElf, waterfolk, witchBoard] as unknown as readonly AbilityFactory[];

/** 这个包里的全部能力文件交出来的能力，按文件名排序 */
export const ABILITY_FILES: readonly AbilityFile[] = FACTORIES.map((file) => file(KIT));

for (const file of ABILITY_FILES) registerAbility(file);
