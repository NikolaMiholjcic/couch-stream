import { contextBridge, ipcRenderer } from 'electron';
import type { ClientMsg, HostMsg } from '@couch/shared';
import { IPC, type HostApi, type HostState } from '../common/ipc';

const api: HostApi = {
  onSignal: (cb) => void ipcRenderer.on(IPC.signal, (_e, id: string, m: ClientMsg) => cb(id, m)),
  sendSignal: (id: string, m: HostMsg) => ipcRenderer.send(IPC.sendSignal, id, m),
  onPeerOpen: (cb) => void ipcRenderer.on(IPC.peerOpen, (_e, id: string) => cb(id)),
  onPeerClose: (cb) => void ipcRenderer.on(IPC.peerClose, (_e, id: string) => cb(id)),
  peerFailed: (id) => ipcRenderer.send(IPC.peerFailed, id),
  input: (id, data) => ipcRenderer.send(IPC.input, id, data),
  onState: (cb) => void ipcRenderer.on(IPC.state, (_e, s: HostState) => cb(s)),
  kick: (id) => ipcRenderer.send(IPC.kick, id),
  forget: (id) => ipcRenderer.send(IPC.forget, id),
  stopEverything: () => ipcRenderer.send(IPC.stop),
  resume: () => ipcRenderer.send(IPC.resume),
  ready: () => ipcRenderer.send(IPC.ready),
  listSources: () => ipcRenderer.invoke(IPC.listSources),
  setSource: (key) => ipcRenderer.send(IPC.setSource, key),
  onRecapture: (cb) => void ipcRenderer.on(IPC.recapture, () => cb()),
  setPlay: (p) => ipcRenderer.send(IPC.setPlay, p),
  setPcPlayer: (on) => ipcRenderer.send(IPC.setPcPlayer, on),
  setAim: (aim) => ipcRenderer.send(IPC.setAim, aim),
  setCrop: (on) => ipcRenderer.send(IPC.setCrop, on),
};

contextBridge.exposeInMainWorld('host', api);
