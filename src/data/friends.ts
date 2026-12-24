// 友情链接数据配置
// 用于管理友情链接页面的数据

export interface FriendItem {
	id: number;
	title: string;
	imgurl: string;
	desc: string;
	siteurl: string;
	tags: string[];
}

// 友情链接数据
export const friendsData: FriendItem[] = [
	{
		id: 1,
		title: "yuyangQ",
		imgurl: "/assets/friends/y1.jpg",
		desc: "实力超群，思路凌厉、操作稳健，貌若冷峻，心实热忱",
		siteurl: "https://yuyangq233-arch.github.io/",
		tags: ["Pwn", "Reverse", "Web"],
	},
	{
		id: 2,
		title: "KanaDE",
		imgurl: "/assets/friends/y2.jpg",
		desc: "一只实力强劲的神秘小猫娘(๑´ㅂ`๑)",
		siteurl: "https://kanade-chan.top/",
		tags: ["Full-stack"],
	},
];

// 获取所有友情链接数据
export function getFriendsList(): FriendItem[] {
	return friendsData;
}

// 获取随机排序的友情链接数据
export function getShuffledFriendsList(): FriendItem[] {
	const shuffled = [...friendsData];
	for (let i = shuffled.length - 1; i > 0; i--) {
		const j = Math.floor(Math.random() * (i + 1));
		[shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
	}
	return shuffled;
}
