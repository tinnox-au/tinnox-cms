# Screens

A **screen** is the place you send content to. Its **player** is the device or browser that shows it. Everyone can check a screen. An **Editor**, **Admin** or **Owner** can set it up and change it.

## Add a screen

Give the screen a name and set the size of the picture the player sends to it.

1. Open **Screens**. Check the list first. If the screen is already there, [pair the existing screen](#pair-an-existing-screen) instead.
2. Select **Add screen**. Enter a **Name** that tells people where to find it, such as **Library foyer**.
3. Check **Site** carefully. It sets the local time for this screen. You can’t change the site after you create the screen.
4. Under **Canvas**, choose a matching size, such as **Landscape 1920 × 1080** or **Portrait 1080 × 1920**. If you have a different size, enter **Width (px)** and **Height (px)**. Check the size with the person who set up the player if you’re unsure.
5. Choose **Default fit**. **Contain** keeps the whole picture. **Cover** fills the area and can crop the edges. Select **Create screen**.

## Pair a new screen

Connect the right player to the name you just created.

1. At **Pair the player**, check the screen name. Open the player on the device at that screen.
2. On **Pair this screen**, read the eight letters and digits. The code works once and lasts 10 minutes. A new code appears when it expires.
3. In the portal, fill in **Pairing code shown on the player**. The portal adds the dash. Select **Pair player**.
4. Look for **Code accepted**. Wait for a **Last report** time under **Player status**. Select **Continue**.

If you’re away from the player, select **Skip for now**. Finish the **Content** step below and [pair later](#pair-an-existing-screen).

## Finish the Content step

Send an existing playlist to the new screen.

If you see **No playlists yet**, select **Finish** and [make your first playlist](getting-started.md#upload-your-picture). If you’d like to choose later, select **Skip and finish**.

1. Under **Choose content**, select a playlist and choose **Assign playlist**.
2. Select **Push now**. Check the screen name, select **Push to 1 screen**, then **Done**. Select **Finish**.

## Pair an existing screen

Finish pairing a screen marked **Not paired** without creating a second entry.

1. In **Screens**, select the screen name. Under **Screen settings**, open **Pairing**.
2. Open the player at that screen. Enter its current code in **Pairing code shown on the player** and select **Pair player**.
3. Look for **Code accepted**. Check **Status** for a recent report. If it says **Nothing pushed**, [assign and push a playlist](playlists.md#assign-a-playlist-to-screens).

## Set working hours

Choose when the screen shows its usual content. Outside these hours the player shows black. An emergency message can still appear.

1. Open the screen and select **Working hours** under **Screen settings**.
2. Turn off **Always on**. Tick the days you want and untick the closed days.
3. Set each day’s start and end times in the time zone shown. The end must be later on the same day. An overnight [schedule event](schedules.md#run-an-event-past-midnight) still has to fit the working hours on both days.
4. Select **Save working hours**. Check for **Working hours saved**.
5. Select **Push to this screen**. Check the screen name, select **Push to 1 screen**, then **Done**.

For content at any hour, turn **Always on** back on, save the hours and push again.

## Check what the player reported

Find out which version the player has and how recent the information is.

1. On **Dashboard**, check the **Screens** counts. Select **Needs attention** to see screens to check first. To find any screen, open **Screens** in the side menu.
2. Select the screen name. Read **Status** with **Last report**. Use **Overview** and **Refresh now** to check again.

   | Status | What it means |
   | --- | --- |
   | **Not paired** | No player is connected to this entry. [Pair the player](#pair-an-existing-screen). |
   | **Nothing pushed** | A player is paired. It hasn’t been sent any content yet. |
   | **Updating** | The player hasn’t reported using the latest push yet. It may still be playing the previous version. |
   | **In sync** | The player reported using the last version pushed. There may still be newer changes waiting in the portal. |
   | **Standing by** | The player has the latest version. Nothing is due to show right now. Check **Working hours** and the dates on the files. |
   | **Not reporting** | The last report is old. Check the player and its connection at the site. |

3. Under **Content**, check **Push state**. **Changes waiting** means the current assignment differs from the last push. **Up to date** means they match.
4. On **Overview**, compare **Downloaded publication** and **Active publication**. Look for **matches desired** beside each. Check **Delivery errors reported by the player** if something is wrong.
5. Check the screen in person or ask someone at the site. A player report can’t tell you whether the physical screen is lit.

![Dashboard counts put two screens in In sync and one in Needs attention. Standing by is included in the In sync count.](images/screen-counts.png)

For notification settings, see [Set a screen alert](reports-and-settings.md#set-a-screen-alert).

[Contents](README.md) · [Next page — Emergency messages](emergency-messages.md)
