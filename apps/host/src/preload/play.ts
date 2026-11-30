import { contextBridge, ipcRenderer } from 'electron';
// Type-only import: a sandboxed preload cannot load shared chunks, so this file must not share runtime code
// with the main preload. The `typeof IPC.x` annotations make the compiler check the channel names still match.
import type { IPC, PlayApi, PlayState } from '../common/ipc';

const PLAY_STATE: typeof IPC.playState = 'couch:play-state';
const RECAPTURE: typeof IPC.recapture = 'couch:recapture';
const PLAY_READY: typeof IPC.playReady = 'couch:play-ready';

const api: PlayApi = {
  onState: (cb) => void ipcRenderer.on(PLAY_STATE, (_e, p: PlayState) => cb(p)),
  onRecapture: (cb) => void ipcRenderer.on(RECAPTURE, () => cb()),
  ready: () => ipcRenderer.send(PLAY_READY),
};

contextBridge.exposeInMainWorld('play', api);
