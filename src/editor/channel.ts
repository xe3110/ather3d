// How editors reach one another: between tabs, or by a server.
/** What carries messages between editors: `tabChannel()`, `roomChannel()`, or your own. */
export interface Channel {
	send(text: string): void;
	/** Set by the tool: takes what the others sent, never one's own. */
	onmessage: ((text: string) => void) | null;
	/** Set by the tool: called whenever it is connected (again), or no longer, and why. */
	onstate: ((open: boolean, why?: string) => void) | null;
	/** Whether it is connected now. */
	readonly open: boolean;
	close(): void;
	/** Whether the far side keeps the scene and hands it to newcomers. If not, the others do. */
	readonly keeps?: boolean;
}

/** Between tabs of one browser. */
export function tabChannel(name: string): Channel {
	const c = new BroadcastChannel(`ather3d:${name}`), channel: Channel = { send: (text) => c.postMessage(text), onmessage: null, onstate: null, open: true, close: () => c.close() };
	c.onmessage = (e) => channel.onmessage?.(e.data as string);
	return channel;
}

/** To a room on a server that runs `serveRooms()` (`ather3d/host`): `wss://example.com/rooms/garden`. It connects again by itself. */
export function roomChannel(url: string, key = ''): Channel {
	let socket: WebSocket, closed = false, wait = 500;
	const channel: Channel = {
		keeps: true,
		get open() {
			return socket.readyState === 1;
		},
		send: (text) => socket.readyState === 1 && socket.send(text),
		onmessage: null,
		onstate: null,
		close: () => ((closed = true), socket.close()),
	};
	const open = (): void => {
		socket = new WebSocket(url);
		socket.onopen = () => (socket.send(JSON.stringify({ do: 'key', key })), (wait = 500), channel.onstate?.(true));
		socket.onmessage = (e) => channel.onmessage?.(e.data as string);
		socket.onclose = ({ code }) => {
			if (closed) return;
			// Trying again wouldn't help with these.
			const why = code === 4001 ? 'the key is wrong' : code === 1009 ? 'the scene is larger than the server takes' : undefined;
			closed = !!why;
			channel.onstate?.(false, why);
			if (why) return;
			setTimeout(() => closed || open(), wait);
			wait = Math.min(15000, wait * 2);
		};
	};
	open();
	return channel;
}
