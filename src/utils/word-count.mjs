/** @param {string} text 由 remark 提取的正文和行内代码。 */
export function calculateWordCount(text) {
	// 保留本站的字数口径，每个汉字、每个英文字母各计一字。
	const chineseChars = text.match(/\p{Script=Han}/gu)?.length ?? 0;
	const englishChars = text.match(/[a-zA-Z]/g)?.length ?? 0;

	// 阅读速度使用每分钟 200 个英文单词、350 个汉字。
	const englishWords = text.match(/[a-zA-Z]+(?:['’-][a-zA-Z]+)*/g)?.length ?? 0;
	const minutes = englishWords / 200 + chineseChars / 350;
	return {
		words: chineseChars + englishChars,
		minutes: Math.max(1, Math.round(minutes)),
		chineseChars,
		englishChars,
	};
}
