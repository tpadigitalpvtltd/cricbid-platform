// Lightweight client-safe realtime channel stub (local BroadcastChannel + HTTP polling handle instant sync)
export const realtimeClient = {
  channel(_name: string) {
    const ch = {
      on(_type: string, _filter: any, _cb?: any) {
        return ch;
      },
      subscribe(_cb?: any) {
        return ch;
      },
      async send(_payload: any) {
        return 'ok';
      },
    };
    return ch;
  },
  removeChannel(_ch: any) {
    return Promise.resolve('ok');
  },
};
