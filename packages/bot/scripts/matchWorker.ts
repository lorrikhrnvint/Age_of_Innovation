// match.ts 开的子进程：收到一个种子，打完这个种子的几局，把结果送回去。主进程断开以后自己退出
import { playSeed, type MatchConfig } from "../src/index.ts";
import { registerBpPlayers } from "./bpFile.ts";
import { registerTunedPlayer } from "./weightsFile.ts";

registerBpPlayers();
registerTunedPlayer();

process.on("message", (msg: { config: MatchConfig; seed: number }) => {
    process.send!(playSeed(msg.config, msg.seed));
});
