# Reports and settings

Use **Reports** to check playback. Use **Settings** to check the organisation, its people and its alert addresses.

[Roles](#check-your-role) · [Playback report](#check-what-played) · [Users](#request-an-invitation) · [Audit log](#find-a-change-in-the-audit-log) · [Licence](#check-a-licence) · [Alert addresses](#choose-who-receives-screen-alerts) · [Screen alerts](#set-a-screen-alert)

## Check your role

Find out which jobs you can do and who can help with the others.

1. Select your initials at the top right. Read the role and organisation under your name.
2. Find your role below. Each role includes the jobs above it in the table.

   | Role | What you can do |
   | --- | --- |
   | **Viewer** | View content, screens, playback reports, licence details, emergency messages and the content and screen audit log. |
   | **Editor** | Make and push content, set up screens, pair players and change a screen’s alert settings. |
   | **Admin** | Manage Editors and Viewers, manage alert addresses, read the full audit log and send or clear emergency messages. |
   | **Owner** | Manage Admins and other Owners as well. Only an Owner can make someone an Admin or Owner. |

## Check what played

Find the plays recorded for a particular screen. Any role can do this.

1. Open **Reports**. On **Playback report**, choose **Period**. For **Custom dates**, set **From** and **To**. Each day follows the screen’s site time zone.
2. Select **Filter screens**. In **Screens in the report**, tick the screen you want. Select **Show 1 screen**.
3. Use **Search items and screens** to narrow the table. Under **Group by**, choose **Screen and item** or **Item**.
4. Read **Plays**, **Time on screen** and **Last played**. Select **Refresh** to check for newer records.

In this example, the player recorded 4 minutes and 53 seconds for the picture. The extra 2 minutes and 1 second under an emergency message don’t count towards that time.

![Playback report for Library foyer. Welcome.png has 27 plays. The time covered by an emergency message appears separately below Time on screen.](images/playback-group.png)

The player records playback. A gap can mean a report is missing. These records can’t tell you whether the physical screen was on.

TINNOX currently keeps playback for 93 days. If you choose an older period, a notice below the download buttons tells you which days may be missing from the report and both files.

## Download a playback report

Get a file you can open in a spreadsheet.

1. Check **Period** and **Filter screens**. The download includes other items in that selection even if you’ve narrowed the table with **Search items and screens**.
2. Select **Download summary (CSV)** for one row per screen, item and day. Choose **Download detail (CSV)** for the individual records.
3. Open the downloaded file. The names and tags are the ones in use now.

## Request an invitation

Ask TINNOX to set up a person in your organisation. You need **Admin** or **Owner**.

1. Open **Settings**, then **Users** under **People**. Select **Invite person**.
2. Enter **Name** and **Work e-mail**. Check the address.
3. Choose a **Role**. An **Admin** can invite an **Editor** or **Viewer**. An **Owner** can also invite an **Admin**.
4. Select **Request invite**. Check **Pending invites** for **Waiting for TINNOX**. The request is still waiting for someone to set up the account.

## Cancel a pending invite

Withdraw a request if the address or role is wrong. You need **Admin** or **Owner**.

1. In **Settings**, open **Users** and find the person under **Pending invites**.
2. Select **Cancel** beside the person. Check the name in the question, then select **Cancel invite**.

## Change someone’s role

Give an existing member different access. An **Admin** can change Editors and Viewers. Ask an **Owner** for changes involving an Admin or Owner.

1. In **Settings**, open **Users**. Find the person and check their current role. You can’t change your own role.
2. Open the three-dot menu beside their name. Select **Change role** and choose the new role.
3. Read the warning before continuing. Reducing access can sign the person out and lose unsaved work. Give them a chance to save first.
4. Select the button naming the new role, such as **Make Editor**. Check the **Role** column afterwards.

## Find a change in the audit log

Check who made a change and when. **Owner** and **Admin** see the full log. **Editor** and **Viewer** see content and screen events.

1. Open **Settings** and select **Audit log** under **Security**.
2. Choose a **Category**, such as **Pushes to screens**. Under **Result**, choose **Succeeded**, **Failed** or **Refused**. Use **Search events** to narrow the results further.
3. Check **Time**, **Action**, **Result**, **Actor** and **Object**. Select the eye icon at the end of the row for details, including **Event ID**. Select **Close**.
4. Select **Clear filters** to start again or **Refresh** to check for new events.

## Check a licence

Find the screen allowance and the dates that apply to your organisation.

1. Open **Settings** and select **Licence** under **Organisation**.
2. Under **This organisation**, check **State** and **Screens**. If a player has just been paired, reload the page to check the count.
3. Under **Licences**, read **First day**, **Last day** and **Status**. The dates use Sydney time.
4. An **Owner** or **Admin** can also check **Licence contacts** and **Notices sent**. To update the list, contact TINNOX support.

## Confirm a licence contact

Confirm that your address should receive licence notices. This is separate from screen alerts.

1. If you’re expecting the email, open **Confirm licence notices from TINNOX CMS**.
2. Open its link. On **Licence notices**, select **Confirm this address**. Look for **Address confirmed**.

## Choose who receives screen alerts

Add a recipient to the organisation’s list. An **Owner** or **Admin** manages the list. It applies to every screen.

1. Open **Settings** and choose **Alert addresses** under **Alerts**.
2. Select **Add address**. Fill in **E-mail address** and select **Add address**.
3. Check for **Waiting for confirmation**. Ask the person to confirm the address using the steps below.

## Confirm an alert address

Finish adding your email address to the screen alert list.

1. If you’re expecting it, open **Confirm alert e-mails from TINNOX CMS** and follow the link.
2. On **Alert e-mails**, select **Confirm this address**. Look for **Alerts confirmed**.
3. An **Owner** or **Admin** can reopen **Alert addresses** to check for **Confirmed**.

## Set a screen alert

Choose how long a screen can go without reporting before an alert is due. You need **Editor**, **Admin** or **Owner**.

1. Open **Screens**, select the screen name and open **Alerts** under **Screen settings**.
2. Set **E-mail when this screen stops reporting**. It starts at **30 minutes**. Only time inside [working hours](screens.md#set-working-hours) counts towards the delay.
3. Tick **Also e-mail when it reports again** for a follow-up. To stop alerts for this screen, choose **Off** in the delay list.
4. Select **Save alerts**. Look for **Alerts saved**.

[Contents](README.md) · [Next page — When something goes wrong](troubleshooting.md)
