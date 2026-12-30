const MainWindow = require('./main');

describe('MainWindow', () => {

    /**
     * Builds a MainWindow-like instance without invoking the real constructor
     * (which would require a full Electron BrowserWindow). `win` is shaped like
     * a real Electron BrowserWindow: it exposes `webContents.send`/`isDestroyed`
     * but has NO top-level `.send()` method - matching the real Electron API,
     * so a regression to `this.win.send(...)` would be caught by these tests.
     */
    function createInstance() {
        const instance = Object.create(MainWindow.prototype);
        instance.logger = { logEvent: jest.fn() };
        instance.app = { onAppQuit: jest.fn() };
        instance.confirmed = false;
        instance.win = {
            close: jest.fn(),
            webContents: {
                send: jest.fn(),
                isDestroyed: () => false
            }
        };
        return instance;
    }

    describe('onClose', () => {
        it('on the first attempt (not yet confirmed): prevents the default close and notifies the renderer', () => {
            const mw = createInstance();
            const event = { preventDefault: jest.fn() };

            mw.onClose(event);

            expect(event.preventDefault).toHaveBeenCalled();
            expect(mw.win.webContents.send).toHaveBeenCalledWith('app-event', {component:'app',closing:true});
        });

        it('once confirmed: lets the close proceed without preventing it or re-notifying the renderer', () => {
            const mw = createInstance()
            mw.confirmed = true
            const event = { preventDefault: jest.fn() };

            mw.onClose(event);

            expect(event.preventDefault).not.toHaveBeenCalled();
            expect(mw.win.webContents.send).not.toHaveBeenCalled();
        });

        it('does not throw even if win has no top-level send method', () => {
            const mw = createInstance();
            expect(typeof mw.win.send).toBe('undefined');

            const event = { preventDefault: jest.fn() };
            expect(() => mw.onClose(event)).not.toThrow();
        });
    });

    describe('setRunInBackground', () => {
        it.each([[true, false], [false, true]])('%s: sets the background throttling to %s', (enabled, throttling) => {
            const mw = createInstance();
            mw.win.isDestroyed = () => false;
            mw.win.webContents.setBackgroundThrottling = jest.fn();

            mw.setRunInBackground(enabled);

            expect(mw.win.webContents.setBackgroundThrottling).toHaveBeenCalledWith(throttling);
        });

        it('does not throw once the window is closed', () => {
            const mw = createInstance();
            mw.win = undefined;
            expect(() => mw.setRunInBackground(true)).not.toThrow();
        });
    });

    describe('confirmClose', () => {
        it('marks the window as confirmed and calls the normal close() (not destroy())', () => {
            const mw = createInstance();

            mw.confirmClose();

            expect(mw.confirmed).toBe(true);
            expect(mw.win.close).toHaveBeenCalled();
        });
    });

    describe('onClosed', () => {
        it('clears win and notifies the app that it should quit', () => {
            const mw = createInstance();

            mw.onClosed();

            expect(mw.win).toBeUndefined();
            expect(mw.app.onAppQuit).toHaveBeenCalled();
        });
    });

});
