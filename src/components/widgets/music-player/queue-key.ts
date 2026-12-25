import { musicPlayerConfig } from "../../../config/musicConfig";

// A backup only needs the selected playlist's identity, not the player.
export const queueKey = [
	"blog:music",
	musicPlayerConfig.mode,
	musicPlayerConfig.server,
	musicPlayerConfig.type,
	musicPlayerConfig.id,
].join(":");
export const favoritesKey = queueKey + ":favorites";
