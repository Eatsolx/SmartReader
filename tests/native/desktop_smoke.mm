#import <AppKit/AppKit.h>
#import <WebKit/WebKit.h>
#import <ScreenCaptureKit/ScreenCaptureKit.h>
#import <objc/runtime.h>
#include <atomic>
static NSString *smokePickerPath;

// Compiled only by the explicit desktop-smoke feature in debug builds.
// Exercises the native picker completion, Rust IPC, assets, worker and release
// CSP. Selection/cancellation are controlled; this is not system-dialog UI E2E.
@interface SRDesktopSmoke : NSObject <WKScriptMessageHandler>
@property(nonatomic, weak) WKWebView *webview;
@property(nonatomic, copy) NSString *file;
@property(nonatomic, copy) NSString *reportPath;
@property(nonatomic, strong) NSWindow *backingWindow;
@property(nonatomic, strong) NSImageView *reference;
@end

@implementation SRDesktopSmoke
// WKSnapshot omits native siblings. Capture only the fixture's own windows
// when explicitly requested; the regular smoke suite needs no capture API.
- (void)captureGlass:(NSString *)name {
    NSInteger number = self.webview.window.windowNumber;
    [SCShareableContent getCurrentProcessShareableContentWithCompletionHandler:^(SCShareableContent *content, NSError *error) {
        SCWindow *target = nil;
        for (SCWindow *window in content.windows) if (window.windowID == number) target = window;
        if (!target) {
            fprintf(stderr, "No fixture window: %s\n", error.description.UTF8String ?: "unavailable");
            exit(1);
        }
        SCContentFilter *filter = [[SCContentFilter alloc] initWithDesktopIndependentWindow:target];
        SCStreamConfiguration *config = [SCStreamConfiguration new];
        config.width = NSWidth(target.frame) * 2;
        config.height = NSHeight(target.frame) * 2;
        config.ignoreShadowsSingleWindow = YES;
        config.showsCursor = NO;
        [SCScreenshotManager captureImageWithFilter:filter configuration:config completionHandler:^(CGImageRef image, NSError *err) {
            if (!image) {
                fprintf(stderr, "Cannot capture fixture: %s\n", err.description.UTF8String);
                exit(1);
            }
            NSBitmapImageRep *bitmap = [[NSBitmapImageRep alloc] initWithCGImage:image];
            NSData *png = [bitmap representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
            [png writeToFile:[self.reportPath stringByAppendingFormat:@".%@.png", name] atomically:YES];
            dispatch_async(dispatch_get_main_queue(), ^{
                [self.webview evaluateJavaScript:@"window.glassCaptured = true" completionHandler:nil];
            });
        }];
    }];
}
- (void)userContentController:(WKUserContentController *)controller didReceiveScriptMessage:(WKScriptMessage *)message {
    if ([message.body[@"stage"] isEqualToString:@"backdrop"] && NSProcessInfo.processInfo.environment[@"SMARTREADER_GLASS_PROBE"]) {
        NSWindow *window = self.webview.window;
        NSString *pattern = message.body[@"pattern"];
        NSView *content = window.contentView;
        NSVisualEffectView *material = nil;
        for (NSView *view in content.subviews) {
            if ([view isKindOfClass:NSVisualEffectView.class]) {
                material = (NSVisualEffectView *)view;
                break;
            }
        }
        NSCAssert(material, @"Missing native window backdrop");
        if ([pattern isEqualToString:@"reference"]) {
            // Window-only captures can omit other windows. Provide a controlled
            // source below the native material to check the complete tint stack.
            self.reference = [[NSImageView alloc] initWithFrame:content.bounds];
            self.reference.image = [NSImage imageWithSize:content.bounds.size flipped:NO drawingHandler:^BOOL(NSRect rect) {
                CGFloat width = NSWidth(rect) / 3;
                [[NSColor colorWithSRGBRed:0.85 green:0.60 blue:0.42 alpha:1] setFill];
                NSRectFill(rect);
                [[NSColor colorWithSRGBRed:0.31 green:0.54 blue:0.75 alpha:1] setFill];
                NSRectFill(NSMakeRect(2 * width, 0, width, NSHeight(rect)));
                [NSColor.whiteColor setFill];
                NSRectFill(NSMakeRect(width, 0, width, NSHeight(rect)));
                [NSColor.blackColor setFill];
                for (CGFloat x = width; x < 2 * width; x += 8) NSRectFill(NSMakeRect(x, 0, 4, NSHeight(rect)));
                return YES;
            }];
            [content addSubview:self.reference positioned:NSWindowBelow relativeTo:nil];
            material.blendingMode = NSVisualEffectBlendingModeWithinWindow;
            return;
        }
        if (!pattern) {
            [self.reference removeFromSuperview];
            self.reference = nil;
            material.blendingMode = NSVisualEffectBlendingModeBehindWindow;
            [window removeChildWindow:self.backingWindow];
            [self.backingWindow orderOut:nil];
            self.backingWindow = nil;
            return;
        }
        if (!self.backingWindow) {
            self.backingWindow = [[NSWindow alloc] initWithContentRect:window.frame styleMask:NSWindowStyleMaskBorderless
                backing:NSBackingStoreBuffered defer:NO];
            self.backingWindow.ignoresMouseEvents = YES;
            [window addChildWindow:self.backingWindow ordered:NSWindowBelow];
        }
        [NSApp activate];
        if ([pattern isEqualToString:@"detail"]) {
            // Fine edges expose direct transmission that a flat color cannot.
            NSImage *tile = [NSImage imageWithSize:NSMakeSize(200, 20) flipped:NO drawingHandler:^BOOL(NSRect rect) {
                [NSColor.whiteColor setFill];
                NSRectFill(rect);
                [NSColor.blackColor setFill];
                for (int x = 0; x < 96; x += 8) NSRectFill(NSMakeRect(x, 0, 4, 20));
                [@"SmartReader" drawAtPoint:NSMakePoint(100, 2) withAttributes:@{
                    NSFontAttributeName: [NSFont boldSystemFontOfSize:14],
                    NSForegroundColorAttributeName: NSColor.blackColor
                }];
                return YES;
            }];
            self.backingWindow.backgroundColor = [NSColor colorWithPatternImage:tile];
        } else {
            self.backingWindow.backgroundColor = [pattern isEqualToString:@"red"] ? NSColor.redColor : NSColor.blueColor;
        }
        [window makeKeyAndOrderFront:nil];
        return;
    }
    if ([message.body[@"stage"] isEqualToString:@"glass"]) {
        NSView *content = self.webview.window.contentView;
        NSView *host = nil;
        for (NSView *view in content.subviews) if ([view.identifier isEqualToString:@"ReaderGlass"]) host = view;
        BOOL valid = host && NSEqualRects(host.frame, content.bounds) && ![host hitTest:NSMakePoint(150, 24)];
        [self.webview evaluateJavaScript:valid ? @"window.validGlass = true" : @"window.validGlass = false" completionHandler:nil];
        return;
    }
    if ([message.body[@"stage"] isEqualToString:@"capture-glass"] && NSProcessInfo.processInfo.environment[@"SMARTREADER_GLASS_PROBE"]) {
        [self captureGlass:message.body[@"name"]];
        return;
    }
    if ([message.body[@"stage"] isEqualToString:@"library-picker"]) {
        smokePickerPath = message.body[@"path"];
        [self.webview evaluateJavaScript:@"window.desktopSmokePickerReady = true" completionHandler:nil];
        return;
    }
    if ([message.body[@"stage"] isEqualToString:@"native-line-end-drag"]) {
        NSWindow *window = self.webview.window;
        [window makeKeyAndOrderFront:nil];
        const double fromX = [message.body[@"fromX"] doubleValue], toX = [message.body[@"toX"] doubleValue];
        const double y = [message.body[@"y"] doubleValue];
        const int steps = 10;
        for (int step = 0; step <= steps + 1; step++) {
            dispatch_after(dispatch_time(DISPATCH_TIME_NOW, step * 20 * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{
                double fraction = fmin(1, (double)step / steps);
                NSPoint point = NSMakePoint(fromX + (toX - fromX) * fraction,
                    self.webview.isFlipped ? y : self.webview.bounds.size.height - y);
                point = [self.webview convertPoint:point toView:nil];
                NSEventType type = step == 0 ? NSEventTypeLeftMouseDown : step == steps + 1 ? NSEventTypeLeftMouseUp : NSEventTypeLeftMouseDragged;
                NSEvent *event = [NSEvent mouseEventWithType:type location:point modifierFlags:0
                    timestamp:NSProcessInfo.processInfo.systemUptime windowNumber:window.windowNumber context:nil
                    eventNumber:step clickCount:1 pressure:step == steps + 1 ? 0 : 1];
                // The background test host has no WindowServer-visible desktop
                // hit region. Route public NSView events to the hit content view.
                NSPoint inParent = [self.webview.superview convertPoint:point fromView:nil];
                NSView *target = [self.webview hitTest:inParent];
                if (type == NSEventTypeLeftMouseDown) [target mouseDown:event];
                else if (type == NSEventTypeLeftMouseDragged) [target mouseDragged:event];
                else [target mouseUp:event];
                if (step == steps + 1) dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 150 * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{
                    [self.webview evaluateJavaScript:@"window.desktopSmokeDragDone = true" completionHandler:nil];
                });
            });
        }
        return;
    }
    if ([message.body[@"stage"] hasPrefix:@"appearance-"]) {
        BOOL dark = [message.body[@"stage"] isEqualToString:@"appearance-dark"];
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 200 * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{
            NSWindow *window = self.webview.window;
            BOOL matches = [window.appearance.name isEqualToString:dark ? NSAppearanceNameDarkAqua : NSAppearanceNameAqua]
                && !window.opaque && window.backgroundColor.alphaComponent == 0
                && self.webview.underPageBackgroundColor.alphaComponent == 0;
            NSString *script = [NSString stringWithFormat:@"window.desktopSmokeNativeAppearance = {theme:'%@',matches:%@}", dark ? @"dark" : @"light", matches ? @"true" : @"false"];
            [self.webview evaluateJavaScript:script completionHandler:nil];
        });
        return;
    }
    if ([message.body[@"stage"] hasPrefix:@"native-zoom-"]) {
        BOOL plus = [message.body[@"stage"] isEqualToString:@"native-zoom-in"];
        NSEvent *event = [NSEvent keyEventWithType:NSEventTypeKeyDown location:NSZeroPoint
            modifierFlags:NSEventModifierFlagCommand | (plus ? NSEventModifierFlagShift : 0)
            timestamp:NSProcessInfo.processInfo.systemUptime windowNumber:self.webview.window.windowNumber
            context:nil characters:plus ? @"+" : @"-" charactersIgnoringModifiers:plus ? @"+" : @"-"
            isARepeat:NO keyCode:plus ? 24 : 27];
        [NSApp postEvent:event atStart:NO];
        return;
    }
    if (message.body[@"ok"] != nil) {
        for (NSWindow *window in NSApp.windows) if ([window isKindOfClass:NSOpenPanel.class]) {
            fprintf(stderr, "DESKTOP_SMOKE: panel visible=%d selected=%s\n", window.isVisible,
                ((NSOpenPanel *)window).URL.description.UTF8String ?: "none");
        }
    }
    NSData *data = [NSJSONSerialization dataWithJSONObject:message.body options:NSJSONWritingPrettyPrinted error:nil];
    fprintf(stderr, "DESKTOP_SMOKE: %s\n", [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding].UTF8String);
    if (message.body[@"ok"] == nil) return;
    if (NSProcessInfo.processInfo.environment[@"SMARTREADER_SMOKE_LIVE_CONFIG"] || NSProcessInfo.processInfo.environment[@"SMARTREADER_SMOKE_LIBRARY_CONFIG"]) {
        WKSnapshotConfiguration *configuration = [WKSnapshotConfiguration new];
        [self.webview takeSnapshotWithConfiguration:configuration completionHandler:^(NSImage *image, NSError *error) {
            (void)error;
            NSBitmapImageRep *bitmap = image ? [[NSBitmapImageRep alloc] initWithData:image.TIFFRepresentation] : nil;
            NSData *png = [bitmap representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
            [png writeToFile:[self.reportPath stringByAppendingString:@".png"] atomically:YES];
            [data writeToFile:self.reportPath atomically:YES];
            exit([message.body[@"ok"] boolValue] ? 0 : 1);
        }];
        return;
    }
    [data writeToFile:self.reportPath atomically:YES];
    exit([message.body[@"ok"] boolValue] ? 0 : 1);
}
@end

static NSWindowOcclusionState smokeVisible(id self, SEL command) {
    (void)self; (void)command;
    return NSWindowOcclusionStateVisible;
}

static NSString *smokeFile;
static BOOL smokeCancelled;
static BOOL smokeCloud;
static BOOL smokeCloudError;
static std::atomic<bool> smokeCloudCancelled(false);
static IMP originalResource, originalDownload, originalCoordinate, originalCancel;

static BOOL smokeResource(id url, SEL selector, id __autoreleasing *value, NSURLResourceKey key, NSError *__autoreleasing *error) {
    if (smokeCloud && [[url path] isEqualToString:smokeFile]) {
        if ([key isEqualToString:NSURLIsUbiquitousItemKey]) { *value = @YES; return YES; }
        if ([key isEqualToString:NSURLUbiquitousItemDownloadingStatusKey]) { *value = NSURLUbiquitousItemDownloadingStatusNotDownloaded; return YES; }
    }
    return ((BOOL (*)(id, SEL, id __autoreleasing *, NSURLResourceKey, NSError *__autoreleasing *))originalResource)(url, selector, value, key, error);
}
static BOOL smokeDownload(id manager, SEL selector, NSURL *url, NSError *__autoreleasing *error) {
    if ([[url path] isEqualToString:smokeFile]) {
        if (smokeCloudError) { if (error) *error = [NSError errorWithDomain:NSURLErrorDomain code:NSURLErrorNotConnectedToInternet userInfo:nil]; return NO; }
        return YES;
    }
    return ((BOOL (*)(id, SEL, NSURL *, NSError *__autoreleasing *))originalDownload)(manager, selector, url, error);
}
static void smokeCoordinate(id coordinator, SEL selector, NSURL *url, NSFileCoordinatorReadingOptions options, NSError *__autoreleasing *error, void (^accessor)(NSURL *)) {
    if ([[url path] isEqualToString:smokeFile]) {
        // A controlled provider delay; no test downloads/evicts any user's files.
        for (int step = 0; step < 30 && !smokeCloudCancelled.load(); step++) [NSThread sleepForTimeInterval:0.05];
        if (smokeCloudCancelled.load()) { if (error) *error = [NSError errorWithDomain:NSCocoaErrorDomain code:NSUserCancelledError userInfo:nil]; }
        else accessor(url);
        return;
    }
    ((void (*)(id, SEL, NSURL *, NSFileCoordinatorReadingOptions, NSError *__autoreleasing *, void (^)(NSURL *)))originalCoordinate)(coordinator, selector, url, options, error, accessor);
}
static void smokeCancelCoordination(id coordinator, SEL selector) {
    smokeCloudCancelled.store(true);
    ((void (*)(id, SEL))originalCancel)(coordinator, selector);
}
static IMP smokeReplace(Class target, SEL selector, IMP replacement) {
    Method method = class_getInstanceMethod(target, selector);
    IMP previous = method_getImplementation(method);
    if (!class_addMethod(target, selector, replacement, method_getTypeEncoding(method))) method_setImplementation(method, replacement);
    return previous;
}
static NSURL *smokeSelectedURL(id panel, SEL command) {
    (void)panel; (void)command;
    return [NSURL fileURLWithPath:smokePickerPath ?: smokeFile];
}
static void smokeBeginSheet(id panel, SEL command, NSWindow *parent, void (^completion)(NSModalResponse)) {
    (void)panel; (void)command;
    NSCAssert(NSThread.isMainThread && parent != nil, @"Picker must have a parent and run on main");
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 300 * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{
        completion(smokeCancelled ? NSModalResponseCancel : NSModalResponseOK);
    });
}
static void smokeOverride(SEL selector, IMP implementation) {
    Method method = class_getInstanceMethod(NSOpenPanel.class, selector);
    if (!class_addMethod(NSOpenPanel.class, selector, implementation, method_getTypeEncoding(method))) {
        method_setImplementation(method, implementation);
    }
}

extern "C" void sr_desktop_smoke(void *pointer) {
    NSDictionary *environment = NSProcessInfo.processInfo.environment;
    NSString *path = environment[@"SMARTREADER_SMOKE_FILE"];
    NSString *report = environment[@"SMARTREADER_SMOKE_REPORT"];
    if (!path || !report) return;
    smokeFile = path;
    smokeCancelled = [environment[@"SMARTREADER_SMOKE_MODE"] isEqualToString:@"cancel"];
    smokeCloud = [environment[@"SMARTREADER_SMOKE_MODE"] hasPrefix:@"cloud"];
    smokeCloudError = [environment[@"SMARTREADER_SMOKE_MODE"] isEqualToString:@"cloud-error"];
    if (smokeCloud) {
        originalResource = smokeReplace(NSURL.class, @selector(getResourceValue:forKey:error:), (IMP)smokeResource);
        originalDownload = smokeReplace(NSFileManager.class, @selector(startDownloadingUbiquitousItemAtURL:error:), (IMP)smokeDownload);
        originalCoordinate = smokeReplace(NSFileCoordinator.class, @selector(coordinateReadingItemAtURL:options:error:byAccessor:), (IMP)smokeCoordinate);
        originalCancel = smokeReplace(NSFileCoordinator.class, @selector(cancel), (IMP)smokeCancelCoordination);
    }
    smokeOverride(@selector(URL), (IMP)smokeSelectedURL);
    smokeOverride(@selector(beginSheetModalForWindow:completionHandler:), (IMP)smokeBeginSheet);
    WKWebView *webview = (__bridge WKWebView *)pointer;
    SRDesktopSmoke *owner = [SRDesktopSmoke new];
    owner.webview = webview;
    owner.file = path;
    owner.reportPath = report;
    [webview.configuration.userContentController addScriptMessageHandler:owner name:@"desktopSmoke"];
    NSString *script = [NSString stringWithUTF8String:
#include "desktop_smoke_script.inc"
    ];
    if (environment[@"SMARTREADER_SMOKE_LIVE_CONFIG"]) {
        NSString *liveScript = [NSString stringWithUTF8String:
#include "live_ai_smoke_script.inc"
        ];
        NSDictionary *liveConfig = [NSJSONSerialization JSONObjectWithData:[environment[@"SMARTREADER_SMOKE_LIVE_CONFIG"] dataUsingEncoding:NSUTF8StringEncoding] options:0 error:nil];
        NSCAssert(liveConfig != nil, @"Invalid live test configuration");
        NSData *json = [NSJSONSerialization dataWithJSONObject:liveConfig options:0 error:nil];
        script = [[NSString stringWithFormat:@"window.desktopSmokeLive = %@;\n", [[NSString alloc] initWithData:json encoding:NSUTF8StringEncoding]] stringByAppendingString:liveScript];
    }
    if (environment[@"SMARTREADER_SMOKE_LIBRARY_CONFIG"]) {
        NSString *libraryScript = [NSString stringWithUTF8String:
#include "library_smoke_script.inc"
        ];
        NSDictionary *config = [NSJSONSerialization JSONObjectWithData:[environment[@"SMARTREADER_SMOKE_LIBRARY_CONFIG"] dataUsingEncoding:NSUTF8StringEncoding] options:0 error:nil];
        NSCAssert(config != nil, @"Invalid library test configuration");
        NSData *json = [NSJSONSerialization dataWithJSONObject:config options:0 error:nil];
        script = [[NSString stringWithFormat:@"window.desktopSmokeLibrary = %@;\n", [[NSString alloc] initWithData:json encoding:NSUTF8StringEncoding]] stringByAppendingString:libraryScript];
    }
    if ([environment[@"SMARTREADER_SMOKE_MODE"] isEqualToString:@"cli"]) {
        script = [@"window.desktopSmokeCli = true;\n" stringByAppendingString:script];
#if __MAC_OS_X_VERSION_MAX_ALLOWED >= 260000
        if (@available(macOS 26, *)) {
            if (!NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceTransparency &&
                !NSWorkspace.sharedWorkspace.accessibilityDisplayShouldIncreaseContrast) {
                script = [@"window.expectGlass = true;\n" stringByAppendingString:script];
                if (environment[@"SMARTREADER_GLASS_PROBE"]) script = [@"window.probeGlass = true;\n" stringByAppendingString:script];
            }
        }
#endif
    }
    if ([environment[@"SMARTREADER_SMOKE_MODE"] hasPrefix:@"note-"]) {
        script = [[NSString stringWithFormat:@"window.noteSmoke = '%@';\n", environment[@"SMARTREADER_SMOKE_MODE"]] stringByAppendingString:script];
    }
    if (smokeCancelled) script = [@"window.desktopSmokeCancel = true;\n" stringByAppendingString:script];
    if (smokeCloud) script = [[NSString stringWithFormat:@"window.desktopSmokeCloud = '%@';\n", environment[@"SMARTREADER_SMOKE_MODE"]] stringByAppendingString:script];
    if (environment[@"SMARTREADER_SMOKE_AI_URL"]) {
        NSData *json = [NSJSONSerialization dataWithJSONObject:@{@"url": environment[@"SMARTREADER_SMOKE_AI_URL"]} options:0 error:nil];
        script = [[NSString stringWithFormat:@"window.desktopSmokeAi = (%@).url;\n", [[NSString alloc] initWithData:json encoding:NSUTF8StringEncoding]] stringByAppendingString:script];
        if (environment[@"SMARTREADER_SMOKE_AI_REUSE"]) script = [@"window.desktopSmokeAiReuse = true;\n" stringByAppendingString:script];
    }
    [webview.configuration.userContentController addUserScript:[[WKUserScript alloc]
        initWithSource:script injectionTime:WKUserScriptInjectionTimeAtDocumentEnd forMainFrameOnly:YES]];
    // Only this debug test window ignores background desktop occlusion. Preserve
    // its original Tauri subclass; production window behavior is unchanged.
    dispatch_async(dispatch_get_main_queue(), ^{
        NSWindow *window = webview.window;
        Class visible = objc_allocateClassPair(window.class, "SRDesktopSmokeWindow", 0);
        class_addMethod(visible, @selector(occlusionState), (IMP)smokeVisible, "Q@:");
        objc_registerClassPair(visible);
        object_setClass(window, visible);
        [NSNotificationCenter.defaultCenter postNotificationName:NSWindowDidChangeOcclusionStateNotification object:window];
    });
    [NSTimer scheduledTimerWithTimeInterval:environment[@"SMARTREADER_SMOKE_LIVE_CONFIG"] ? 300 : environment[@"SMARTREADER_SMOKE_LIBRARY_CONFIG"] ? 90 : 35 repeats:NO block:^(NSTimer *timer) {
        (void)timer;
        [webview evaluateJavaScript:@"window.desktopSmokeFinish?.(false, 'Native test timed out')" completionHandler:nil];
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 2 * NSEC_PER_SEC), dispatch_get_main_queue(), ^{ exit(1); });
    }];
}
