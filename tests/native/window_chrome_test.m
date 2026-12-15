#import "../../src-tauri/native/window_chrome.m"

static void check(BOOL condition, NSString *message) {
    if (!condition) { fprintf(stderr, "FAIL: %s\n", message.UTF8String); exit(1); }
}

int main(void) {
    @autoreleasepool {
        [NSApplication sharedApplication];
        NSWindow *window = [[NSWindow alloc] initWithContentRect:NSMakeRect(0, 0, 1040, 780)
            styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskClosable | NSWindowStyleMaskMiniaturizable | NSWindowStyleMaskResizable
            backing:NSBackingStoreBuffered defer:NO];
        SRWindowChrome *chrome = [[SRWindowChrome alloc] initWithWindow:window];
        check(window.titleVisibility == NSWindowTitleHidden, @"native window title is hidden");
        check(window.titlebarAppearsTransparent, @"titlebar is transparent");
        check((window.styleMask & NSWindowStyleMaskFullSizeContentView) != 0, @"content extends under titlebar");
        check(window.titlebarSeparatorStyle == NSTitlebarSeparatorStyleNone, @"no titlebar separator");
        check([window.appearance.name isEqualToString:NSAppearanceNameAqua], @"neutral light native appearance");
        NSVisualEffectView *backdrop = (NSVisualEffectView *)window.contentView.subviews.firstObject;
        check([backdrop isKindOfClass:NSVisualEffectView.class] &&
            backdrop.blendingMode == NSVisualEffectBlendingModeBehindWindow, @"desktop supplies the window material");
        check(backdrop.alphaValue == 1 && backdrop.state == NSVisualEffectStateActive,
            @"the desktop is always seen through the full-strength blur");
        check(!window.opaque && window.backgroundColor.alphaComponent == 0 && window.alphaValue == 1,
            @"only the backdrop is transparent");
        NSButton *close = [window standardWindowButton:NSWindowCloseButton];
        check(close != nil, @"real AppKit close button retained");
        if (!NSWorkspace.sharedWorkspace.isVoiceOverEnabled) check(close.alphaValue == 0, @"buttons start invisible");
        [chrome mouseEntered:nil];
        check(close.alphaValue == 1, @"hover reveals native controls");
        chrome.revealed = NO;
        [chrome applyVisibility];
        if (!NSWorkspace.sharedWorkspace.isVoiceOverEnabled) check(close.alphaValue == 0, @"controls can hide again");
        [chrome menuBegan:nil];
        check(close.alphaValue == 1, @"menu interaction keeps controls visible");
        [chrome menuEnded:nil];
        [window setContentSize:NSMakeSize(800, 600)];
        [chrome windowChanged:nil];
        check(NSMaxY(chrome.tracking.rect) == NSHeight(window.contentView.bounds), @"hotspot follows resized window top");
        check(chrome.tracking.rect.size.height == 44, @"hotspot does not reserve layout space");
        check(NSEqualRects(backdrop.frame, window.contentView.bounds), @"material tracks the window size");
        sr_set_appearance((__bridge void *)window, true);
        check([window.appearance.name isEqualToString:NSAppearanceNameDarkAqua], @"native controls use Dark Aqua");
        check(window.backgroundColor.alphaComponent == 0, @"theme switches preserve the desktop backdrop");
        sr_set_appearance((__bridge void *)window, false);
        check([window.appearance.name isEqualToString:NSAppearanceNameAqua], @"light appearance can be restored");
        puts("PASS: native AppKit chrome, hover, menu pinning and resized hotspot");
    }
    return 0;
}
