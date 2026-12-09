# Requirements Document

## Introduction

Temporary File Share is a small web application for sharing pasted text and uploaded files of any type (documents, images, audio, video, archives, and others) between devices. A Visitor pastes text or uploads a file on one laptop and opens the same Item from that laptop or from another one. Every Item can be viewed in the browser when its type supports it, and every Item can be downloaded. Each Item expires after a duration chosen by the uploader (10 minutes, 1 hour, 6 hours, or 24 hours), after which the Item is no longer available.

The application is a Node.js/Express server with a plain HTML frontend, deployed as a single Render web service. All Items are held in server memory (RAM) with no external storage. The following limitations are accepted: Items are lost when the server restarts or redeploys, the Render free tier sleeps after about 15 minutes without traffic (which deletes all Items), and the service has about 512 MB of RAM, so per-Item and total size limits apply.

The Homepage lists every current Item; there are no share codes and no access protection. Anyone who can reach the site can view and download every listed Item.

Out of scope: manual deletion of Items, user accounts or passwords, share codes, persistent storage, and rate limiting.

## Glossary

- **File_Share_App**: The Node.js/Express web application, consisting of the HTTP server and the HTML frontend the server delivers, deployed as one Render web service.
- **Visitor**: Any person using the File_Share_App from any browser on any device.
- **Item**: One unit of shared content held by the File_Share_App. An Item is either a Text_Item or a File_Item.
- **Text_Item**: An Item created from text pasted into the Upload_Form.
- **File_Item**: An Item created from one file selected in the Upload_Form.
- **Item_Identifier**: The unique identifier the File_Share_App assigns to an Item and uses in the URLs that view or download the Item.
- **Display_Name**: The name shown for an Item. For a File_Item, the Display_Name is the sanitized original file name. For a Text_Item, the Display_Name is derived from the text as defined in Requirement 1.
- **Item_Size**: The number of bytes of an Item's content. For a Text_Item, the Item_Size is the length of the text encoded as UTF-8.
- **Item_Store**: The component of the File_Share_App that holds Item content and metadata in the server process memory, with no persistent storage.
- **Stored_Total**: The sum of the Item_Size values of all Items held in the Item_Store.
- **Homepage**: The page of the File_Share_App served at the root path `/`, containing the Storage_Notice, the Upload_Form, and the Item_List.
- **Upload_Form**: The form on the Homepage for submitting either pasted text or one file, together with an Expiry_Duration.
- **Item_List**: The list on the Homepage that shows the Active_Items held in the Item_Store.
- **Viewer**: The page of the File_Share_App that displays one Item, addressed by a URL containing the Item_Identifier.
- **Expiry_Duration**: The lifetime selected for an Item. The allowed values are 10 minutes, 1 hour, 6 hours, and 24 hours.
- **Expiry_Time**: The server time at which an Item expires, equal to the server time at which the Item was created plus the Item's Expiry_Duration.
- **Active_Item**: An Item whose Expiry_Time is later than the current server time.
- **Expired_Item**: An Item whose Expiry_Time is equal to or earlier than the current server time.
- **Time_Remaining**: For an Active_Item, the Expiry_Time minus the current server time.
- **Content_Category**: The classification that determines how the Viewer displays an Item. The values are Image, PDF, Text, Audio, Video, and Download_Only.
- **Image_Extension**: One of the file name extensions `.png`, `.jpg`, `.jpeg`, `.gif`, `.webp`, `.bmp`, `.avif`.
- **PDF_Extension**: The file name extension `.pdf`.
- **Audio_Extension**: One of the file name extensions `.mp3`, `.wav`, `.ogg`, `.oga`, `.m4a`, `.aac`, `.flac`, `.opus`.
- **Video_Extension**: One of the file name extensions `.mp4`, `.webm`, `.ogv`, `.mov`.
- **Text_Extension**: One of the file name extensions `.txt`, `.md`, `.csv`, `.tsv`, `.log`, `.json`, `.yaml`, `.yml`, `.ini`, `.toml`, `.css`, `.js`, `.ts`, `.py`, `.java`, `.c`, `.cpp`, `.h`, `.cs`, `.go`, `.rb`, `.rs`, `.php`, `.sh`, `.sql`.
- **Active_Content_Extension**: One of the file name extensions whose content a browser can execute as script when rendered with its native media type: `.html`, `.htm`, `.xhtml`, `.shtml`, `.svg`, `.xml`, `.xsl`, `.xslt`, `.mht`, `.mhtml`.
- **Inline_Content_Response**: An HTTP response from the File_Share_App that delivers Item content for display inside the browser.
- **Download_Response**: An HTTP response from the File_Share_App that delivers Item content as a file to save, carrying the header `Content-Disposition: attachment`.
- **Per_Item_Limit**: The maximum allowed Item_Size. The default is 25 MB (26,214,400 bytes).
- **Total_Memory_Limit**: The maximum allowed Stored_Total. The default is 200 MB (209,715,200 bytes).
- **Storage_Notice**: Text on the Homepage stating that Items are kept in server memory and can be deleted before their Expiry_Time when the server restarts, redeploys, or sleeps after a period without traffic.

## Requirements

### Requirement 1: Share pasted text

**User Story:** As a Visitor, I want to paste text and share it, so that I can open the same text on another laptop.

#### Acceptance Criteria

1. WHEN a Visitor submits the Upload_Form with pasted text and no file, THE File_Share_App SHALL create a Text_Item whose content preserves every character, whitespace character, and line break of the submitted text.
2. WHEN the File_Share_App creates a Text_Item, THE File_Share_App SHALL set the Display_Name to the first 60 characters of the first line of the text that contains a non-whitespace character, followed by "…" when that line is longer than 60 characters.
3. IF the pasted text is empty or contains only whitespace characters and no file is selected, THEN THE File_Share_App SHALL reject the submission with HTTP status 400 and an error message stating that there is nothing to share.
4. WHEN the File_Share_App creates a Text_Item, THE File_Share_App SHALL respond with the Item_Identifier, Display_Name, Item_Size, and Expiry_Time of the new Text_Item.
5. THE File_Share_App SHALL assign the Content_Category Text to every Text_Item.

### Requirement 2: Upload a file

**User Story:** As a Visitor, I want to upload a file of any type, so that I can open or download the file on another laptop.

#### Acceptance Criteria

1. WHEN a Visitor submits the Upload_Form with one file and no pasted text, THE File_Share_App SHALL create a File_Item whose content is byte-for-byte identical to the uploaded file.
2. THE File_Share_App SHALL accept files of every file name extension and every declared content type, subject only to the limits in Requirement 8.
3. WHEN the File_Share_App creates a File_Item, THE File_Share_App SHALL set the Display_Name to the original file name with directory path components and control characters removed.
4. IF the sanitized file name is longer than 255 characters, THEN THE File_Share_App SHALL shorten the Display_Name to 255 characters while keeping the file name extension.
5. IF the sanitized file name is empty, THEN THE File_Share_App SHALL set the Display_Name to "unnamed-file".
6. WHEN the File_Share_App creates a File_Item, THE File_Share_App SHALL respond with the Item_Identifier, Display_Name, Item_Size, Content_Category, and Expiry_Time of the new File_Item.
7. IF a submission contains both non-whitespace pasted text and a file, THEN THE File_Share_App SHALL reject the submission with HTTP status 400 and an error message stating that only one item can be shared per submission.
8. IF a submission contains more than one file, THEN THE File_Share_App SHALL reject the submission with HTTP status 400 and an error message stating that only one file can be shared per submission.

### Requirement 3: Choose an expiry duration

**User Story:** As a Visitor, I want to choose how long an Item stays available, so that short-lived content disappears soon and longer-lived content stays for the day.

#### Acceptance Criteria

1. THE Upload_Form SHALL offer the Expiry_Duration options "10 minutes", "1 hour", "6 hours", and "24 hours", in that order.
2. WHEN the Homepage loads, THE Upload_Form SHALL preselect the Expiry_Duration "1 hour".
3. WHEN the File_Share_App creates an Item, THE File_Share_App SHALL set the Expiry_Time to the server time of creation plus the submitted Expiry_Duration.
4. IF a submission contains no Expiry_Duration, THEN THE File_Share_App SHALL use the Expiry_Duration of 1 hour.
5. IF a submission contains an Expiry_Duration value other than the four allowed values, THEN THE File_Share_App SHALL reject the submission with HTTP status 400 and an error message listing the allowed values.

### Requirement 4: Upload_Form feedback

**User Story:** As a Visitor, I want clear feedback while and after I submit, so that I know whether my Item was shared.

#### Acceptance Criteria

1. THE Upload_Form SHALL provide a multi-line text area for pasted text, a file selector that accepts one file, an Expiry_Duration selector, and a submit control.
2. THE Upload_Form SHALL display the Per_Item_Limit in megabytes next to the file selector.
3. WHILE a submission is being sent to the File_Share_App, THE Upload_Form SHALL display an in-progress indicator and disable the submit control.
4. WHEN the File_Share_App accepts a submission, THE Upload_Form SHALL clear the text area and the file selector, display a confirmation message containing the Display_Name of the new Item, and reload the Item_List.
5. WHEN the File_Share_App rejects a submission, THE Upload_Form SHALL display the error message returned by the File_Share_App and keep the entered text and the selected Expiry_Duration.
6. IF a Visitor selects a file whose size exceeds the Per_Item_Limit, THEN THE Upload_Form SHALL display an error message stating the Per_Item_Limit in megabytes and cancel the submission before any file bytes are sent.

### Requirement 5: List current Items on the Homepage

**User Story:** As a Visitor on any laptop, I want the Homepage to list every current Item, so that I can find and open what was shared without a share code.

#### Acceptance Criteria

1. WHEN a Visitor opens the Homepage, THE Homepage SHALL display the Item_List containing every Active_Item held in the Item_Store.
2. THE Item_List SHALL contain only Active_Items.
3. THE Item_List SHALL order Items by creation time, newest first.
4. THE Item_List SHALL display, for every listed Item, the Display_Name, the type ("Text" for a Text_Item and the upper-case file name extension for a File_Item, or "File" when the File_Item has no extension), the Item_Size in human-readable units (B, KB, or MB with one decimal place), and the Time_Remaining.
5. THE Item_List SHALL display a View action that opens the Viewer for every listed Item whose Content_Category is Image, PDF, Text, Audio, or Video.
6. THE Item_List SHALL display the label "Preview not available" in place of the View action for every listed Item whose Content_Category is Download_Only.
7. THE Item_List SHALL display a Download action for every listed Item.
8. WHILE the Item_Store holds no Active_Items, THE Homepage SHALL display the message "No items shared yet." in place of the Item_List entries.
9. THE Homepage SHALL format Time_Remaining as hours and minutes when 1 minute or more remains, and as seconds when less than 1 minute remains.
10. WHILE the Homepage is open, THE Homepage SHALL update every displayed Time_Remaining once per second.
11. THE Homepage SHALL compute every displayed Time_Remaining from the remaining duration reported by the File_Share_App server, independent of the clock setting of the Visitor's device.
12. WHEN the displayed Time_Remaining of a listed Item reaches zero, THE Homepage SHALL remove that Item from the Item_List.
13. WHILE the Homepage is open, THE Homepage SHALL reload the Item_List from the File_Share_App server every 30 seconds, so that Items created from other devices appear.

### Requirement 6: View an Item in the browser

**User Story:** As a Visitor, I want to view an Item directly in the browser, so that I can read or watch the content without downloading the content first.

#### Acceptance Criteria

1. WHEN a Visitor opens the Viewer URL of an Active_Item from any device, THE Viewer SHALL display the Display_Name, the Item_Size, the Time_Remaining, a Download action, and the Item content according to the Item's Content_Category.
2. WHEN the Viewer displays an Item whose Content_Category is Image, THE Viewer SHALL display the image inline, scaled down to fit the width of the browser window.
3. WHEN the Viewer displays an Item whose Content_Category is PDF, THE Viewer SHALL display the PDF inline using the browser's built-in PDF viewer.
4. WHEN the Viewer displays an Item whose Content_Category is Text, THE Viewer SHALL display the content as plain text in a monospace font with line breaks and whitespace preserved.
5. WHEN the Viewer displays an Item whose Content_Category is Audio, THE Viewer SHALL display an audio player with play, pause, and seek controls.
6. WHEN the Viewer displays an Item whose Content_Category is Video, THE Viewer SHALL display a video player with play, pause, seek, and full-screen controls.
7. WHEN the Viewer displays an Item whose Content_Category is Download_Only, THE Viewer SHALL display the message "Preview is not available for this file type." together with the Download action.
8. IF the browser fails to load the content of an Item whose Content_Category is Image, Audio, or Video, THEN THE Viewer SHALL display the message "This browser cannot preview this file." together with the Download action.
9. WHEN the File_Share_App receives a request for an Inline_Content_Response that carries a valid HTTP `Range` header, THE File_Share_App SHALL respond with HTTP status 206 and the requested byte range, so that audio and video playback can seek.
10. THE Viewer SHALL compute the displayed Time_Remaining from the remaining duration reported by the File_Share_App server and update the displayed Time_Remaining once per second.
11. WHEN the displayed Time_Remaining in the Viewer reaches zero, THE Viewer SHALL replace the Item content and the Download action with the message "This item has expired."

### Requirement 7: Download an Item

**User Story:** As a Visitor, I want to download any Item, so that I keep a local copy on the laptop I am using.

#### Acceptance Criteria

1. WHEN a Visitor selects the Download action of an Active_Item, THE File_Share_App SHALL return a Download_Response containing the Item content.
2. WHEN the File_Share_App returns a Download_Response for a File_Item, THE File_Share_App SHALL return content that is byte-for-byte identical to the content received at upload.
3. WHEN the File_Share_App returns a Download_Response for a File_Item, THE File_Share_App SHALL set the saved file name to the Display_Name, encoded so that non-ASCII characters in the Display_Name are preserved.
4. WHEN the File_Share_App returns a Download_Response for a Text_Item, THE File_Share_App SHALL set the saved file name to "pasted-text-" followed by the first 8 characters of the Item_Identifier and the extension ".txt".
5. WHEN the File_Share_App returns a Download_Response for a Text_Item, THE File_Share_App SHALL set the `Content-Type` header to `text/plain; charset=utf-8` and return the text encoded as UTF-8.
6. WHEN the File_Share_App returns a Download_Response, THE File_Share_App SHALL set the `Content-Length` header to the Item_Size.

### Requirement 8: Enforce size and memory limits

**User Story:** As the operator of the File_Share_App, I want per-Item and total memory limits, so that uploads cannot exhaust the 512 MB of RAM on the Render service.

#### Acceptance Criteria

1. IF the content of an uploaded file exceeds the Per_Item_Limit, THEN THE File_Share_App SHALL stop receiving the upload, discard the bytes received for that upload, and respond with HTTP status 413 and an error message stating the Per_Item_Limit in megabytes.
2. IF the UTF-8 encoded length of pasted text exceeds the Per_Item_Limit, THEN THE File_Share_App SHALL reject the submission with HTTP status 413 and an error message stating the Per_Item_Limit in megabytes.
3. IF storing a new Item would make the Stored_Total exceed the Total_Memory_Limit, THEN THE File_Share_App SHALL reject the submission with HTTP status 507 and an error message stating that storage is full and that space becomes available as Items expire.
4. THE Item_Store SHALL keep the Stored_Total at or below the Total_Memory_Limit, including while the File_Share_App receives several uploads concurrently.
5. WHEN the File_Share_App rejects a submission, THE Item_Store SHALL keep the same set of Items and the same Stored_Total as before the submission.
6. WHERE the environment variable `MAX_ITEM_MB` is set to a positive number, THE File_Share_App SHALL use that number of megabytes as the Per_Item_Limit.
7. WHERE the environment variable `TOTAL_STORAGE_MB` is set to a positive number, THE File_Share_App SHALL use that number of megabytes as the Total_Memory_Limit.
8. IF the environment variable `MAX_ITEM_MB` or `TOTAL_STORAGE_MB` is set to a value that is not a positive number, THEN THE File_Share_App SHALL log a warning naming the variable and use the default value for the corresponding limit.

### Requirement 9: Expire Items

**User Story:** As a Visitor, I want Items to disappear after the chosen duration, so that shared content does not stay available longer than intended.

#### Acceptance Criteria

1. WHEN the File_Share_App receives a request to view, download, or fetch inline content for an Expired_Item, THE File_Share_App SHALL respond with HTTP status 404, including when the Item_Store has not yet removed the Expired_Item.
2. WHEN the Expiry_Time of an Item passes, THE Item_Store SHALL remove the Item's content and metadata within 60 seconds after the Expiry_Time.
3. WHEN the Item_Store removes an Item, THE Item_Store SHALL reduce the Stored_Total by the Item_Size of the removed Item.
4. IF the File_Share_App receives a Viewer request for an Item_Identifier that does not identify an Active_Item, THEN THE File_Share_App SHALL respond with HTTP status 404 and a page stating "This item has expired or does not exist." with a link to the Homepage.
5. IF the File_Share_App receives a content or download request for an Item_Identifier that does not identify an Active_Item, THEN THE File_Share_App SHALL respond with HTTP status 404 and an error message stating that the item has expired or does not exist.
6. WHEN the File_Share_App process starts, THE Item_Store SHALL contain zero Items and a Stored_Total of zero.

### Requirement 10: Serve uploaded content safely

**User Story:** As a Visitor, I want uploaded HTML, SVG, and other active content to be unable to run scripts on the site, so that viewing a shared Item cannot attack me or other Visitors.

#### Acceptance Criteria

1. WHEN the File_Share_App creates a File_Item, THE File_Share_App SHALL assign the Content_Category from the file name extension, matched without regard to letter case, and disregard the content type declared by the uploading browser.
2. THE File_Share_App SHALL assign the Content_Category Image to File_Items with an Image_Extension, PDF to File_Items with the PDF_Extension, Audio to File_Items with an Audio_Extension, Video to File_Items with a Video_Extension, and Text to File_Items with a Text_Extension or an Active_Content_Extension.
3. THE File_Share_App SHALL assign the Content_Category Download_Only to every File_Item whose file name has no extension or an extension outside the lists in Acceptance Criterion 2.
4. WHEN the File_Share_App returns an Inline_Content_Response for an Item whose Content_Category is Text, THE File_Share_App SHALL set the `Content-Type` header to `text/plain; charset=utf-8`.
5. WHEN the File_Share_App returns an Inline_Content_Response for an Item whose Content_Category is Image, PDF, Audio, or Video, THE File_Share_App SHALL set the `Content-Type` header to the standard media type for the file name extension.
6. THE File_Share_App SHALL include the header `X-Content-Type-Options: nosniff` on every Inline_Content_Response and every Download_Response.
7. WHEN the File_Share_App returns an Inline_Content_Response, THE File_Share_App SHALL include a `Content-Security-Policy` header that prevents the delivered content from running scripts in the File_Share_App origin.
8. IF the File_Share_App receives a request for an Inline_Content_Response for an Item whose Content_Category is Download_Only, THEN THE File_Share_App SHALL return a Download_Response instead.
9. THE Homepage SHALL render every Display_Name and all other Item metadata as literal text, so that HTML markup contained in a Display_Name is shown as characters.
10. THE Viewer SHALL render every Display_Name and all Text content as literal text, so that HTML markup contained in a Display_Name or in Text content is shown as characters.
11. WHEN the File_Share_App creates an Item, THE File_Share_App SHALL assign an Item_Identifier generated from at least 128 bits of output from a cryptographically secure random number generator.

### Requirement 11: In-memory storage notice and Render deployment

**User Story:** As the operator of the File_Share_App, I want the app to run as a single Render web service and to warn Visitors about in-memory storage, so that deployment stays simple and Visitors know Items can vanish early.

#### Acceptance Criteria

1. THE Homepage SHALL display the Storage_Notice above the Upload_Form.
2. THE File_Share_App SHALL listen for HTTP requests on the TCP port given by the environment variable `PORT`, and on port 3000 when `PORT` is not set.
3. THE File_Share_App SHALL start with the single command `npm start` and run without an external database, object storage service, or other external service.
4. THE File_Share_App SHALL run on Node.js version 20 or later.
