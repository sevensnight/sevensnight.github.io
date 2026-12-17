import type { ProfileConfig } from "../types/config";

// 个人资料配置
export const profileConfig: ProfileConfig = {
	avatar: "assets/images/avatar.png", // 相对于 /src 目录。如果以 '/' 开头，则相对于 /public 目录
	name: "柒柒七夜",
	bio: "A wanderer of the clouds and winds is he,This wolf-dragon messenger, who walks the sky.",
	typewriter: {
		enable: true, // 启用个人简介打字机效果
		speed: 50, // 打字速度（毫秒）
	},
	links: [
		{
			name: "Bilibili",
			icon: "fa7-brands:bilibili",
			url: "https://space.bilibili.com/482336224",
		},
		{
			name: "GitHub",
			icon: "fa7-brands:github",
			url: "https://github.com/sevensnight",
		},
		{
			name: "博客园",
			icon: "fa7-solid:graduation-cap",
			url: "https://www.cnblogs.com/SevensNight",
		},
	],
};
