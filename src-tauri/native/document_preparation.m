#import <Foundation/Foundation.h>
#include <stdlib.h>
#include <string.h>

@interface SRFilePreparation : NSObject
@property(nonatomic, strong) NSFileCoordinator *coordinator;
@property(atomic) BOOL cancelled;
@property(atomic) BOOL timedOut;
@end
@implementation SRFilePreparation
@end

static NSMutableDictionary<NSString *, SRFilePreparation *> *SRPreparations(void) {
    static NSMutableDictionary *requests;
    static dispatch_once_t once;
    dispatch_once(&once, ^{ requests = [NSMutableDictionary new]; });
    return requests;
}

void sr_cancel_preparation(const char *identifier) {
    NSString *key = [NSString stringWithUTF8String:identifier];
    SRFilePreparation *request;
    @synchronized(SRPreparations()) { request = SRPreparations()[key]; }
    request.cancelled = YES;
    [request.coordinator cancel];
}

// Runs on a blocking worker, never the AppKit/UI or async-executor thread.
void sr_request_metadata_download(const char *path) {
    @autoreleasepool {
        NSURL *url = [NSURL fileURLWithFileSystemRepresentation:path isDirectory:NO relativeToURL:nil];
        [NSFileManager.defaultManager startDownloadingUbiquitousItemAtURL:url error:nil];
    }
}

// Coordination materializes File Provider documents as well as iCloud items.
// Only the returned path crosses FFI; document bytes stay in the file service.
char *sr_prepare_pdf(const char *path, const char *identifier, void *context,
    void (*downloading)(void *), bool (*cancelled)(void *), char **failure) {
    @autoreleasepool {
        NSCAssert(!NSThread.isMainThread, @"Cloud preparation must not block AppKit");
        NSURL *url = [NSURL fileURLWithFileSystemRepresentation:path isDirectory:NO relativeToURL:nil];
        NSString *key = [NSString stringWithUTF8String:identifier];
        SRFilePreparation *request = [SRFilePreparation new];
        request.coordinator = [[NSFileCoordinator alloc] initWithFilePresenter:nil];
        @synchronized(SRPreparations()) { SRPreparations()[key] = request; }
        BOOL scoped = [url startAccessingSecurityScopedResource];
        dispatch_source_t deadline = dispatch_source_create(DISPATCH_SOURCE_TYPE_TIMER, 0, 0,
            dispatch_get_global_queue(QOS_CLASS_UTILITY, 0));
        dispatch_source_set_timer(deadline, dispatch_time(DISPATCH_TIME_NOW, 120 * NSEC_PER_SEC), DISPATCH_TIME_FOREVER, NSEC_PER_SEC);
        dispatch_source_set_event_handler(deadline, ^{
            request.timedOut = YES;
            [request.coordinator cancel];
        });
        dispatch_resume(deadline);
        NSError *error;
        __block NSURL *readyURL;
        NSNumber *ubiquitous;
        NSString *status;
        [url getResourceValue:&ubiquitous forKey:NSURLIsUbiquitousItemKey error:nil];
        [url getResourceValue:&status forKey:NSURLUbiquitousItemDownloadingStatusKey error:nil];
        BOOL needsDownload = ubiquitous.boolValue && ![status isEqualToString:NSURLUbiquitousItemDownloadingStatusCurrent]
            && ![status isEqualToString:NSURLUbiquitousItemDownloadingStatusDownloaded];
        if (needsDownload) {
            downloading(context);
            [NSFileManager.defaultManager startDownloadingUbiquitousItemAtURL:url error:&error];
        }
        if (!error && !cancelled(context) && !request.cancelled) {
            [request.coordinator coordinateReadingItemAtURL:url options:NSFileCoordinatorReadingWithoutChanges
                error:&error byAccessor:^(NSURL *materializedURL) { readyURL = materializedURL; }];
        }
        dispatch_source_cancel(deadline);
        @synchronized(SRPreparations()) { [SRPreparations() removeObjectForKey:key]; }
        char *result = NULL;
        if (cancelled(context) || request.cancelled) *failure = strdup("已取消打开。");
        else if (request.timedOut) *failure = strdup("下载等待超时，请检查网络，或先在 Finder 中下载文件后重试。");
        else if (error || !readyURL.fileSystemRepresentation) *failure = strdup(needsDownload
            ? "无法下载 iCloud 文件，请检查网络和 iCloud 登录状态后重试。"
            : "无法准备这个文件。如果文件位于云盘，请检查网络或先在 Finder 中下载后重试。");
        else result = strdup(readyURL.fileSystemRepresentation);
        if (scoped) [url stopAccessingSecurityScopedResource];
        return result;
    }
}

void sr_free_prepared_string(char *value) { free(value); }
