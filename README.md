# Studyboard

Studyboard is a web app for keeping track of class assignments. I wanted one place to see what I still need to do, what’s due soon, and what I already finished.

## How to run it

1. Make sure you have Node.js 24 or newer.
2. Open a terminal in the project folder and run `npm start`.
3. Open [http://127.0.0.1:3000](http://127.0.0.1:3000) and click **Create an account**.

The app creates its SQLite database the first time it runs. Everything is saved in the `data` folder. There are no npm dependencies to install or API keys to set up.

## What you can do

| # | Feature | How it works |
|---|---|---|
| 1 | Create an account | Register with an email and password. |
| 2 | Sign in | Sign back in to see your saved assignments. |
| 3 | Sign out | End your current session. |
| 4 | Add an assignment | Enter a title, course, due date, priority, and optional notes. |
| 5 | Edit an assignment | Change any of those fields. |
| 6 | Delete an assignment | Confirm the deletion before it goes through. |
| 7 | Complete or reopen an assignment | Switch an assignment between open and completed. |
| 8 | Search | Find assignments by title, course, or notes. |
| 9 | Filter by course | See assignments for one class at a time. |
| 10 | Filter by status | See open assignments or completed ones. |
| 11 | Filter by priority | Show only high, medium, or low priority work. |
| 12 | Sort assignments | Sort by deadline, priority, recently added, or title. |
| 13 | See your progress | Check the totals for open, completed, due soon, and overdue assignments. |
| 14 | See what’s up next | See up to three open assignments due in the next seven calendar days, including today. |
| 15 | Export to CSV | Download all your assignments to open in a spreadsheet. |

The rubric gives the grading criteria for 15 features. It does not list the individual features, so this table lists the 15 implemented for Studyboard.

[Project documentation](DOCUMENTATION.md)
