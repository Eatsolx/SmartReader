#import <AppKit/AppKit.h>
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>

typedef void (*SRPickCompletion)(void *context, const char *path, const char *error);

// Created, presented, and completed on AppKit's main thread. The completion copies
// the selected path into Rust before AppKit releases the panel or its URL.
void sr_pick_pdf(void *pointer, void *context, SRPickCompletion completion, bool markdown) {
    NSCAssert(NSThread.isMainThread, @"The file picker must run on the main thread");
    NSWindow *window = (__bridge NSWindow *)pointer;
    if (window.attachedSheet) {
        completion(context, NULL, "请先关闭当前文件选择窗口。");
        return;
    }
    NSOpenPanel *panel = [NSOpenPanel openPanel];
    panel.allowedContentTypes = markdown ? @[UTTypePDF, [UTType typeWithFilenameExtension:@"md"], [UTType typeWithFilenameExtension:@"markdown"]] : @[UTTypePDF];
    panel.allowsMultipleSelection = NO;
    // Let the reader show its own cancellable preparation state after selection.
    panel.canDownloadUbiquitousContents = NO;
    panel.canChooseFiles = YES;
    panel.canChooseDirectories = NO;
    panel.resolvesAliases = YES;
    panel.appearance = window.effectiveAppearance;
    [panel beginSheetModalForWindow:window completionHandler:^(NSModalResponse response) {
        if (response == NSModalResponseCancel) {
            completion(context, NULL, NULL);
        } else if (response != NSModalResponseOK) {
            completion(context, NULL, "文件选择未能完成，请重试或将 PDF 拖入窗口。");
        } else {
            const char *path = panel.URL.fileSystemRepresentation;
            if (path) completion(context, path, NULL);
            else completion(context, NULL, "未能取得所选文件的路径，请重新选择 PDF。");
        }
    }];
}

void sr_pick_folder(void *pointer, void *context, SRPickCompletion completion) {
    NSCAssert(NSThread.isMainThread, @"The folder picker must run on the main thread");
    NSWindow *window = (__bridge NSWindow *)pointer;
    if (window.attachedSheet) {
        completion(context, NULL, "请先关闭当前文件选择窗口。");
        return;
    }
    NSOpenPanel *panel = [NSOpenPanel openPanel];
    panel.canChooseFiles = NO;
    panel.canChooseDirectories = YES;
    panel.canCreateDirectories = YES;
    panel.canDownloadUbiquitousContents = NO;
    panel.allowsMultipleSelection = NO;
    panel.resolvesAliases = YES;
    panel.prompt = @"选择文件夹";
    panel.appearance = window.effectiveAppearance;
    [panel beginSheetModalForWindow:window completionHandler:^(NSModalResponse response) {
        if (response == NSModalResponseCancel) completion(context, NULL, NULL);
        else if (response == NSModalResponseOK && panel.URL.fileSystemRepresentation)
            completion(context, panel.URL.fileSystemRepresentation, NULL);
        else completion(context, NULL, "未能选择文件夹，请重试。");
    }];
}
