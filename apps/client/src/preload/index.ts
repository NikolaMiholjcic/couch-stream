import { contextBridge, ipcRenderer } from 'electron';
import { IPC, type ClientApi } from '../common/ipc';

const api: ClientApi = {
  getRecord: () => ipcRenderer.invoke(IPC.getRecord),
  saveRecord: (r) => ipcRenderer.invoke(IPC.saveRecord, r),
  clearRecord: () => ipcRenderer.invoke(IPC.clearRecord),
  probeCert: (address) => ipcRenderer.invoke(IPC.probeCert, address),
  trustCert: (address, hex) => ipcRenderer.invoke(IPC.trustCert, address, hex),
  toggleFullscreen: () => ipcRenderer.send(IPC.fullscreen),
  defaultName: () => ipcRenderer.invoke(IPC.defaultName),
};

contextBridge.exposeInMainWorld('client', api);
