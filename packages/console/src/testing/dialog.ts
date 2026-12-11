// jsdom has no modal dialog: these two methods do what a browser does to
// the `open` attribute, and tell the page when the dialog closes.
export function installModalDialog(): void {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function () {
    if (!this.hasAttribute('open')) return
    this.removeAttribute('open')
    this.dispatchEvent(new Event('close'))
  }
}
