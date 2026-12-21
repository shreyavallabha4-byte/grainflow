GRAINFLOW - SMART FARMER PROCUREMENT SYSTEM

CONTENTS
- index.html       Home page
- register.html    Farmer registration with English, Hindi, Telugu, Kannada and Tamil voice input
- token.html       Registration token and farmer details
- dashboard.html   Queue position and estimated waiting time
- officer.html       Officer admin dashboard, farmer search and live queue management
- officer-login.html Officer sign-in page
- style.css       Website styling
- script.js       Frontend logic and voice input
- app.py           Flask API and SQLite database
- requirements.txt Python packages

RUN ON WINDOWS
1. Extract this ZIP to a folder.
2. Open that folder in VS Code.
3. Open Terminal > New Terminal.
4. Run: py -m pip install -r requirements.txt
5. If GrainFlow is already running, stop it before continuing. Use Ctrl+C if it was started in the terminal, or VS Code's Run > Stop Debugging if it was started with the debugger. Restarting is required to load the latest routes and apply database migrations.
6. Configure local demo officer credentials in the same PowerShell terminal. The username can be `officer`; choose and enter a private password when prompted. These values must match the credentials entered on the sign-in page:
   $env:GRAINFLOW_OFFICER_USERNAME = "officer"
   $password = Read-Host "Choose an officer password" -AsSecureString
   $env:GRAINFLOW_OFFICER_PASSWORD = (New-Object System.Net.NetworkCredential("", $password)).Password
   $env:GRAINFLOW_SECRET_KEY = py -c "import secrets; print(secrets.token_hex(32))"
7. Run: py app.py. Startup creates the database or migrates an existing farmers table.
8. Open Chrome and visit: http://127.0.0.1:5000
9. Register a farmer. New tokens start as Pending.
10. Open http://127.0.0.1:5000/officer.html, sign in, and accept or reject pending tokens. Officers can also use Register Token to create a farmer record in the same SQLite database.
11. Open the farmer dashboard. Approval changes appear automatically within 15 seconds.

IMPORTANT
- Always open the website through http://127.0.0.1:5000, not by double-clicking index.html.
- Keep the terminal running while using the website.
- Stop the server with Ctrl+C in the terminal.
- Do not open grainflow.db in a database editor while the app is running.
- Existing database files are not included in this ZIP; a fresh database is created on first run.
- Voice input supports English, Hindi, Telugu, Kannada and Tamil in supported Chrome/Edge browsers and may ask for microphone permission.
- Select a voice language and say the name, mobile number, village, grain and quantity using the field labels shown in that language.
- Farmer registrations start with approval status Pending. Officers can accept or reject each token once; the dashboard asks for confirmation before either decision.
- Rejecting a token requires a reason. Accept/reject decisions and their farmer notifications are saved together in SQLite; duplicate approval notifications are prevented.
- The farmer dashboard loads notifications only for the token saved on that browser, displays the newest first, and refreshes them every 10 seconds. Accepted notices include procurement details; rejected notices include the officer's reason.
- Only Accepted tokens enter the active procurement queue. Accepted bookings can then move through Waiting -> In Progress -> Completed. Pending, Rejected, and Completed tokens are excluded.
- The signed-in officer dashboard lists all tokens, shows Pending/Accepted/Rejected counts, supports name/token search and approval filters, and includes View Details for each record.
- Officer-created tokens start Pending, use the same locked unique-token generator as farmer registration, and appear immediately in the officer list. The officer can open or share the generated farmer-dashboard link for that token.
- Registration and the officer token-list API use the same SQLite file at `grainflow.db` in the project folder. The officer dashboard fetches all tokens, including Pending, Accepted, and Rejected, and refreshes the list every 10 seconds.
- The officer dashboard also tracks the selected date's live queue. Farmer dashboards refresh approval status automatically.
- Officer pages and status APIs require the configured officer login. Keep credentials private and do not expose this demo over an untrusted network.
- Unrestricted login that accepts any username and password is not enabled. It would allow anyone to approve or reject farmer tokens and must not be used on a public or production website.
- Estimated waiting time is a simple demo calculation of 5 minutes per farmer ahead.
- On startup, the app adds the approval_status column to an existing farmers table and migrates legacy Accepted/Rejected records.
- On startup, the app creates the notifications table in the same project-local SQLite database if it does not already exist.
