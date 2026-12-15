#import <AppKit/AppKit.h>
#import <objc/runtime.h>

typedef void (*SRKeyAction)(const char *action);
@interface SRKeyboardShortcuts : NSObject
@property(nonatomic, strong) id monitor;
@end
@implementation SRKeyboardShortcuts
- (void)dealloc { if (self.monitor) [NSEvent removeMonitor:self.monitor]; }
@end

// Catch both = and Shift+= (plus), numpad keys and non-Latin input sources
// before NSMenu/WebKit can interpret them as browser-level page magnification.
void sr_install_shortcuts(void *pointer, SRKeyAction action) {
    NSWindow *window = (__bridge NSWindow *)pointer;
    static char key;
    if (objc_getAssociatedObject(window, &key)) return;
    SRKeyboardShortcuts *owner = [SRKeyboardShortcuts new];
    __weak NSWindow *parent = window;
    owner.monitor = [NSEvent addLocalMonitorForEventsMatchingMask:NSEventMaskKeyDown handler:^NSEvent *(NSEvent *event) {
        NSWindow *target = parent;
        if (!target || event.window != target || target.attachedSheet || NSApp.modalWindow) return event;
        NSEventModifierFlags flags = event.modifierFlags;
        if (!(flags & (NSEventModifierFlagCommand | NSEventModifierFlagControl)) || (flags & NSEventModifierFlagOption)) return event;
        NSString *characters = event.charactersIgnoringModifiers;
        BOOL plus = event.keyCode == 24 || event.keyCode == 69 || [characters isEqualToString:@"+"] || [characters isEqualToString:@"="];
        BOOL minus = event.keyCode == 27 || event.keyCode == 78 || [characters isEqualToString:@"-"];
        if (!plus && !minus) return event;
        action(plus ? "zoom-in" : "zoom-out");
        return nil;
    }];
    objc_setAssociatedObject(window, &key, owner, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
}
