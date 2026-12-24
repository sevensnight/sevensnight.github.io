const day = 86_400_000;

// Dates have already been normalized to the site's calendar. Use UTC for
// grid arithmetic so a browser's DST change cannot shift the next column.
export function halfYear<T>(
	year: number,
	firstMonth: 0 | 6,
	days: Map<string, T[]>,
) {
	const first = Date.UTC(year, firstMonth, 1);
	const offset = (new Date(first).getUTCDay() + 6) % 7;
	const position = (date: number) => offset + (date - first) / day;
	const count = position(Date.UTC(year, firstMonth + 6, 1));
	const columns = Math.ceil(count / 7);
	const months = Array.from({ length: 6 }, (_, index) => {
		const month = firstMonth + index;
		const column = Math.floor(position(Date.UTC(year, month, 1)) / 7);
		return { month: month + 1, column };
	});
	const cells = [...days].flatMap(([date, entries]) => {
		const index = position(Date.parse(date));
		if (
			!Number.isInteger(index) ||
			index < offset ||
			index >= count ||
			!entries.length
		)
			return [];
		return [{ column: Math.floor(index / 7), row: index % 7, date, entries }];
	});
	return {
		firstMonth,
		columns,
		months,
		cells,
		offset,
		tail: columns * 7 - count,
	};
}
