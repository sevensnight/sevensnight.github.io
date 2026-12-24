// Share one read-only stream across editor tabs, leaving connections for images.
const clients = new Set();
const stream = new EventSource("/theme-events");
let latest;
stream.onmessage = ({ data }) => {
	latest = data;
	for (const port of clients) port.postMessage(data);
};
self.onconnect = ({ ports: [port] }) => {
	clients.add(port);
	if (latest) port.postMessage(latest);
	port.onmessage = () => {
		clients.delete(port);
		port.close();
	};
};
