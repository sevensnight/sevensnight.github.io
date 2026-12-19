export interface ArchivePanelProps {
	sortedPosts: Post[];
}

export interface Post {
	id: string;
	url?: string;
	canResume: boolean;
	data: {
		title: string;
		tags: string[];
		category?: string;
		published: Date;
		_publishedDateOnly: boolean;
		alias?: string;
		permalink?: string;
	};
}

export interface Group {
	year: number;
	posts: Post[];
}
