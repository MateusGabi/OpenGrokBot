// Bridge used by the renderer running inside Electron. The window has a hidden
// native title bar, so the header draws its own minimize/maximize/close buttons
// (exposed as window.desktop) instead of relying on an overlay that would cover
// the web content. Office management lives inside the app too, so the renderer
// also gets window.offices plus the menu-open notification.
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('desktop', {
  minimize: () => ipcRenderer.invoke('window:minimize'),
  toggleMaximize: () => ipcRenderer.invoke('window:toggle-maximize'),
  close: () => ipcRenderer.invoke('window:close'),
  isMaximized: () => ipcRenderer.invoke('window:is-maximized'),
  onMaximizedChange: (callback) => {
    const listener = (_event, maximized) => callback(maximized)
    ipcRenderer.on('window:maximized-change', listener)
    return () => ipcRenderer.removeListener('window:maximized-change', listener)
  },
})

const calls = ['list', 'create', 'add', 'open', 'rename', 'remove', 'close']
const offices = Object.fromEntries(calls.map((name) => [name, (...args) => ipcRenderer.invoke(`offices:${name}`, ...args)]))
offices.onOpen = (callback) => {
  const listener = () => callback()
  ipcRenderer.on('offices:open', listener)
  return () => ipcRenderer.removeListener('offices:open', listener)
}
contextBridge.exposeInMainWorld('offices', offices)
