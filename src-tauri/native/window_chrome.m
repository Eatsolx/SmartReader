#import <AppKit/AppKit.h>
#import <objc/runtime.h>

// Original implementation. Architecture reference: PageFlow's Apache-2.0
// WindowChromeController. Keep native controls and let AppKit own fullscreen.
@interface SRWindowChrome : NSObject
@property(nonatomic, weak) NSWindow *window;
@property(nonatomic, strong) NSTrackingArea *tracking;
@property(nonatomic, strong) id clickMonitor;
@property(nonatomic) BOOL revealed;
@property(nonatomic) BOOL libraryVisible;
@property(nonatomic) BOOL menuTracking;
@property(nonatomic) NSUInteger generation;
- (instancetype)initWithWindow:(NSWindow *)window;
@end

@implementation SRWindowChrome
- (instancetype)initWithWindow:(NSWindow *)window {
    self = [super init];
    if (!self) return nil;
    self.window = window;
    window.titleVisibility = NSWindowTitleHidden;
    window.titlebarAppearsTransparent = YES;
    window.styleMask |= NSWindowStyleMaskFullSizeContentView;
    window.titlebarSeparatorStyle = NSTitlebarSeparatorStyleNone;
    window.appearance = [NSAppearance appearanceNamed:NSAppearanceNameAqua];
    window.colorSpace = NSColorSpace.sRGBColorSpace;
    // One native material below the transparent WebKit canvas. Keep it at
    // full strength so desktop text never shows through the page margins.
    window.opaque = NO;
    window.backgroundColor = NSColor.clearColor;
    NSView *content = window.contentView;
    NSVisualEffectView *backdrop = [[NSVisualEffectView alloc] initWithFrame:content.bounds];
    backdrop.identifier = @"ReaderBackdrop";
    backdrop.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
    backdrop.blendingMode = NSVisualEffectBlendingModeBehindWindow;
    backdrop.material = NSVisualEffectMaterialUnderWindowBackground;
    backdrop.state = NSVisualEffectStateActive;
    [content addSubview:backdrop positioned:NSWindowBelow relativeTo:nil];
    NSNotificationCenter *nc = NSNotificationCenter.defaultCenter;
    for (NSNotificationName name in @[
        NSWindowDidBecomeKeyNotification, NSWindowDidResignKeyNotification,
        NSWindowDidBecomeMainNotification, NSWindowDidResizeNotification,
        NSWindowDidEnterFullScreenNotification, NSWindowDidExitFullScreenNotification,
        NSWindowDidEndLiveResizeNotification
    ]) [nc addObserver:self selector:@selector(windowChanged:) name:name object:window];
    [nc addObserver:self selector:@selector(menuBegan:) name:NSMenuDidBeginTrackingNotification object:nil];
    [nc addObserver:self selector:@selector(menuEnded:) name:NSMenuDidEndTrackingNotification object:nil];
    [self rebuildTrackingArea];
    [self applyVisibility];
    __weak SRWindowChrome *weakSelf = self;
    self.clickMonitor = [NSEvent addLocalMonitorForEventsMatchingMask:NSEventMaskLeftMouseDown handler:^NSEvent *(NSEvent *event) {
        SRWindowChrome *owner = weakSelf;
        NSButton *close = [owner.window standardWindowButton:NSWindowCloseButton];
        if (owner && event.window == owner.window && close.alphaValue < 0.01 && [owner pointerInside]) {
            // A hidden button must never receive an accidental first click.
            owner.revealed = YES;
            [owner applyVisibility];
            return nil;
        }
        return event;
    }];
    return self;
}
- (NSRect)revealRect {
    NSView *view = self.window.contentView;
    return NSMakeRect(0, view.isFlipped ? 0 : NSHeight(view.bounds) - 44, 112, 44);
}
- (BOOL)pointerInside {
    NSWindow *window = self.window;
    NSPoint point = [window.contentView convertPoint:window.mouseLocationOutsideOfEventStream fromView:nil];
    return NSPointInRect(point, [self revealRect]);
}
- (void)rebuildTrackingArea {
    NSView *view = self.window.contentView;
    if (self.tracking) [view removeTrackingArea:self.tracking];
    self.tracking = [[NSTrackingArea alloc] initWithRect:[self revealRect]
        options:NSTrackingMouseEnteredAndExited | NSTrackingActiveAlways
        owner:self userInfo:nil];
    [view addTrackingArea:self.tracking];
}
- (void)applyVisibility {
    NSWindow *window = self.window;
    BOOL fullscreen = (window.styleMask & NSWindowStyleMaskFullScreen) != 0;
    BOOL visible = self.libraryVisible || self.revealed || self.menuTracking || NSWorkspace.sharedWorkspace.isVoiceOverEnabled || fullscreen;
    for (NSNumber *kind in @[@(NSWindowCloseButton), @(NSWindowMiniaturizeButton), @(NSWindowZoomButton)]) {
        NSButton *button = [window standardWindowButton:kind.unsignedIntegerValue];
        button.alphaValue = visible ? 1.0 : 0.0;
    }
}
- (void)mouseEntered:(NSEvent *)event {
    self.generation += 1;
    self.revealed = YES;
    [self applyVisibility];
}
- (void)mouseExited:(NSEvent *)event {
    NSUInteger generation = ++self.generation;
    __weak SRWindowChrome *weakSelf = self;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 500 * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{
        SRWindowChrome *owner = weakSelf;
        if (!owner || owner.generation != generation) return;
        owner.revealed = [owner pointerInside];
        [owner applyVisibility];
    });
}
- (void)windowChanged:(NSNotification *)notification {
    [self rebuildTrackingArea];
    self.revealed = self.window.isKeyWindow && [self pointerInside];
    [self applyVisibility];
}
- (void)menuBegan:(NSNotification *)notification { self.menuTracking = YES; [self applyVisibility]; }
- (void)menuEnded:(NSNotification *)notification { self.menuTracking = NO; [self applyVisibility]; }
- (void)dealloc {
    [NSNotificationCenter.defaultCenter removeObserver:self];
    if (self.tracking) [self.window.contentView removeTrackingArea:self.tracking];
    if (self.clickMonitor) [NSEvent removeMonitor:self.clickMonitor];
}
@end

static char chromeKey;

void sr_install_chrome(void *pointer) {
    NSCAssert(NSThread.isMainThread, @"Window chrome must be installed on the main thread");
    NSWindow *window = (__bridge NSWindow *)pointer;
    if (!objc_getAssociatedObject(window, &chromeKey)) {
        SRWindowChrome *chrome = [[SRWindowChrome alloc] initWithWindow:window];
        objc_setAssociatedObject(window, &chromeKey, chrome, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    }
}

void sr_show_library_chrome(void *pointer, bool visible) {
    NSWindow *window = (__bridge NSWindow *)pointer;
    SRWindowChrome *chrome = objc_getAssociatedObject(window, &chromeKey);
    chrome.libraryVisible = visible;
    [chrome applyVisibility];
}

void sr_set_appearance(void *pointer, bool dark) {
    NSCAssert(NSThread.isMainThread, @"Appearance must change on the main thread");
    NSWindow *window = (__bridge NSWindow *)pointer;
    window.appearance = [NSAppearance appearanceNamed:dark ? NSAppearanceNameDarkAqua : NSAppearanceNameAqua];
}
