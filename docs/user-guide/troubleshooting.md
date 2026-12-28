# When something goes wrong

Start with the problem you can see. A **Viewer** can check a screen, its content and its last report. Ask an **Editor**, **Admin** or **Owner** to change content or settings.

## You can't sign in

Get back in after a forgotten password or a change of phone.

1. If you forgot your password, open the portal address and select **Sign in**. Choose **Forgot your password?** on the next page. A code goes to your email address. You still need the code from your authenticator app.
2. If you lost your authenticator app or have a new phone, ask an **Owner** or **Admin** in your organisation. They ask TINNOX to reset your sign-in. You’ll get an email with a temporary password that lasts one day. Then [sign in as you did the first time](getting-started.md#sign-in-for-the-first-time).
3. If you’re the only **Owner**, contact TINNOX support.

## A button is missing

Check that you’re in the right organisation and have the access you need.

1. Select your initials. Read the name of the organisation and [check your role](reports-and-settings.md#check-your-role).
2. If you need to make a change, ask an **Admin** or **Owner** to check your role. For **Send emergency message**, an **Admin** or **Owner** can open **Dashboard**.

## The player was not paired

Connect the player without adding the screen again.

1. If you saw **Code accepted**, check **Last report** first. The player may still be picking up the connection.
2. If you saw **The player was not paired**, check the screen name. Read the current code from **Pair this screen** on that player. An old or used code won’t work.
3. In **Screens**, open the screen, select **Pairing** and [try the current code](screens.md#pair-an-existing-screen). If the error returns, note the **Request reference**.

## The file won't upload

Find out whether the file reached the library and what to change.

1. In **Add media**, look for **Not sent** or **Upload failed** beside the file. Check the [file limits](media.md#check-a-file-before-you-upload-it). If the size looks exactly like the limit, try a smaller file.
2. If the file reached **All media**, select **Failed** and read the reason under its name.

   | Message | What to try |
   | --- | --- |
   | **The file content is not a JPEG, PNG or MP4 file.** | Save a copy in an accepted format. Changing just the letters after the dot won’t convert the file. |
   | **The image dimensions exceed the allowed size.** | Reduce the width or height. Check the total number of pixels too. |
   | **The video codec is not supported.** | Ask for a new copy saved as H.264 in an MP4 file. |
   | **The video is longer than the allowed duration.** | Use a clip of 10 minutes or less. |
   | **The video resolution exceeds the allowed size.** | Ask for a copy no wider than 3840 pixels and no taller than 2160 pixels. |

3. [Upload the new copy](media.md#upload-pictures-or-videos). Wait for **Ready** before you look for it in a playlist.

## The screen still shows the old picture

Check where the update stopped before sending anything again.

1. In **Screens**, open the screen and check the name under **Content**. Check that you saved the right playlist, layout or schedule.
2. Read **Push state**. If it says **Not pushed yet** or **Changes waiting**, [push the saved changes](playlists.md#push-saved-changes).
3. If it says **Up to date**, check **Status** and **Last report**. On **Overview**, select **Refresh now**. Look for **matches desired** beside **Active publication**.
4. If the player is **In sync**, check which [event has priority](schedules.md#decide-which-event-wins) and the picture’s [availability dates](media.md#set-the-dates-when-a-file-can-play).

## The screen is black or says Waiting for content

Work out whether anything is due to play.

1. Open the screen. **Nothing pushed** means you still need to [send content](playlists.md#assign-a-playlist-to-screens).
2. If you see **Standing by**, open **Working hours**. Check the day and local time at the site. Outside those hours the player normally shows black.
3. Check **Content**. If it’s a schedule, open **Schedules** and check the **Default playlist** as well as the event. Make sure at least one item is available now.
4. If the portal says **In sync**, ask someone at the site to check what’s visible on the screen.

## The screen says Not reporting

Find out how old the information is and whether the player has come back.

1. Open the screen and read **Last report**. **STALE** means the information may be out of date.
2. Ask someone at the site to check that the screen and player are on and the player has a network connection.
3. In **Overview**, select **Refresh now**. Check for a newer report and read **Delivery errors reported by the player**.

## A cleared message is still showing

Check the message and the affected player separately.

1. Select your initials and **Emergency messages**. Find the heading under **Recent messages**. Check for **Cleared** or **Expired**.
2. If it’s still **Active**, ask an **Owner** or **Admin** to [check the message](emergency-messages.md#check-which-players-responded).
3. Check **Last report** on the affected screen. A disconnected player can keep showing the message. Ask someone on site to check the player and what’s visible.

## Gather details for support

Give TINNOX enough information to find the right screen and event.

1. Note the organisation, screen name, site, local date and time, and your role. On the screen page, find **Screen ID** under **Details**. Use **Copy screen ID** if needed.
2. Write down what you selected, what you expected and what happened. Include the name of the file, playlist, layout or schedule involved.
3. Copy the exact error message. Include the error’s **Code** and **Request reference** if shown. Note the screen’s **Status** and **Last report** time. Leave out passwords, one-time codes, pairing codes and private links.
4. If the problem continues, contact TINNOX support with those details.

[Contents](README.md) · [Next page — Words used in the portal](glossary.md)
