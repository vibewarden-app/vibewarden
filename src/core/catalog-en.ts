// Titoli e spiegazioni delle regole in inglese. L'italiano è in catalog.ts.
// Stesso tono: frasi brevi, niente gergo, cosa può fare concretamente un malintenzionato.

export const RULES_EN: Record<string, { title: string; risk: string }> = {
  SEC001: {
    title: 'Anthropic API key in the code',
    risk: 'Anyone who sees the code can use your key to run Claude on your bill. It can reach hundreds of euros in a few hours, and you only notice when the invoice arrives.',
  },
  SEC002: {
    title: 'OpenAI API key in the code',
    risk: 'Anyone who sees the code can use your OpenAI key at your expense. Stolen keys are often resold and drained within hours.',
  },
  SEC003: {
    title: 'Stripe live secret key in the code',
    risk: 'With your Stripe secret key an attacker can read your customers\' data, issue refunds or create charges from your account. It is like leaving the till keys on the counter.',
  },
  SEC004: {
    title: 'Stripe test key in the code',
    risk: 'It is a test key and moves no real money, but it reveals how your Stripe account is set up. It usually means the live key is handled the same way.',
  },
  SEC005: {
    title: 'Supabase service_role key in the code',
    risk: 'The service_role key bypasses every database security rule (RLS). Whoever finds it can read, change or delete the data of all your users.',
  },
  SEC006: {
    title: 'AWS credentials in the code',
    risk: 'With AWS credentials an attacker can get into your cloud services and steal files. They often also spin up servers to mine cryptocurrency, and the bill comes to you.',
  },
  SEC007: {
    title: 'GitHub token in the code',
    risk: 'A GitHub token can read, and often change, your repositories, private ones included. An attacker could steal code or slip in malicious code.',
  },
  SEC008: {
    title: 'Private key in the code',
    risk: 'A private key proves your identity to servers and services. Whoever has it can pretend to be you or your server.',
  },
  SEC009: {
    title: 'Secret key of an external service in the code',
    risk: 'Anyone who sees the code can use this key in your name: burn your AI credits, send emails or messages from your account, read the data of the connected service. The bill or the damage falls on you.',
  },
  SEC010: {
    title: 'Secret in a variable visible to the browser',
    risk: 'Variables starting with NEXT_PUBLIC_, VITE_, EXPO_PUBLIC_ and similar are copied into the code sent to the browser. Anyone who opens your site can read them in a few clicks and use the secret in your name.',
  },
  SEC011: {
    title: 'Database password written in the connection string',
    risk: 'The connection string contains the user and password of a database reachable from the internet. Whoever reads it can connect directly and read, change or delete all the data, bypassing your app.',
  },
  SEC015: {
    title: 'Possible secret in a variable with a sensitive name',
    risk: 'A long, random value is assigned to a variable like JWT_SECRET, apiKey or password. If it really is a secret, anyone reading the code can use it: for example to sign fake login tokens or get into a service in your name.',
  },
  SEC020: {
    title: 'Secret still present in the git history',
    risk: 'The secret is gone from the current files but is still in past commits. Anyone with access to the repository can easily recover it: treat it as compromised and rotate it.',
  },
  ENV001: {
    title: '.env file committed to the repository',
    risk: 'The .env file usually holds passwords and keys. Since it is in the repository, anyone with access (the whole world, if the repo is public) can read them.',
  },
  ENV002: {
    title: '.env file not protected by .gitignore',
    risk: 'The .env file is not excluded from git: the next "git add ." will commit it together with the keys inside. One moment of distraction is enough to publish them.',
  },
  DBG001: {
    title: 'Database dump or file in the project',
    risk: 'A database dump can contain emails, hashed passwords and personal data of your users. If the repository is shared or published, that data becomes everyone\'s.',
  },
  DBG002: {
    title: 'Log or debug file in the project',
    risk: 'Log and debug files can contain internal paths, detailed errors or user data. They help an attacker understand how your app is built.',
  },
  DBG003: {
    title: 'Source map in the public folder',
    risk: 'Source maps let anyone rebuild the original source code of your frontend, comments included. They make it much easier to look for weak spots.',
  },
  COR001: {
    title: 'CORS open to everyone together with login cookies',
    risk: 'The server wants to accept requests from any site along with login cookies. Browsers block this combination, but the usual next step (accepting any origin) lets a malicious site act on behalf of your users.',
  },
  COR002: {
    title: 'CORS that accepts any site together with login cookies',
    risk: 'The server says "yes" to any site that asks, cookies included. A malicious site visited by your users can read their private data from your API.',
  },
  COR003: {
    title: 'CORS open to any site',
    risk: 'Any website can call your API from its visitors\' browsers. That is fine for public data, but it should be restricted if the API returns information not meant for everyone.',
  },
  DEP001: {
    title: 'Dependency with a known vulnerability',
    risk: 'One of the libraries you use has a public, documented security flaw. Attackers look precisely for apps on old versions, because they already know how to attack them.',
  },
  DEP002: {
    title: 'Python dependencies without a pinned version',
    risk: 'Without an exact version every install can download a different version of the library, even a compromised one. You cannot be sure what is running in production.',
  },
  DEP003: {
    title: 'Project without a lockfile',
    risk: 'Without a lockfile every install can pick different versions of your dependencies. You cannot control which versions you use, nor notice if a compromised one arrives.',
  },
  SUP001: {
    title: 'Supabase table without Row Level Security',
    risk: 'Without RLS anyone with the public key, which is in your site\'s code, can read and change the whole table straight from the browser. The developer tools are all it takes.',
  },
  SUP002: {
    title: 'Supabase policy that lets anyone write',
    risk: 'A "using (true)" or "with check (true)" rule on insert, update or delete lets everyone through. An attacker can alter or delete other users\' data.',
  },
  SUP003: {
    title: 'service_role key used in browser code',
    risk: 'This file runs in your visitors\' browsers, so everything in it is readable. Whoever extracts the service_role key gets full access to the database, with no rules at all.',
  },
  FIR001: {
    title: 'Firebase rules open to everyone',
    risk: 'The rules let anyone, even without logging in, read or write this data. An attacker can download all of it, or flood it with fake data, in minutes. Public reading is fine only for content that everyone is meant to see, such as public posts.',
  },
  API001: {
    title: 'API that changes data with no visible login check',
    risk: 'We found no authentication check in this API that changes data. If it is really missing, anyone who knows the address can create, change or delete data on behalf of your users.',
  },
  API002: {
    title: 'API with no visible login check',
    risk: 'We found no authentication check in this API. If it returns private data, anyone who knows the address can read it.',
  },
  SUP101: {
    title: 'Supabase policy that does not check the owner',
    risk: 'The table has an owner column (e.g. user_id), but no policy compares it with the logged-in user (auth.uid()). Probably every logged-in user can see or change everyone else\'s data.',
  },
  SUP102: {
    title: 'Public Supabase Storage bucket',
    risk: 'Every file in this bucket can be downloaded by anyone with the link, without logging in. That is fine for public images, not for documents, private avatars or user attachments.',
  },
  SUP103: {
    title: 'Security definer function without search_path',
    risk: 'The function runs with the permissions of its creator, usually the admin. Without a fixed search_path, a user can make it use database objects they created, with privileges they should not have.',
  },
  SUP104: {
    title: 'Supabase view that bypasses Row Level Security',
    risk: 'A view in the public schema without security_invoker reads tables with the owner\'s permissions and ignores RLS. Anyone with the public key can read through the view data the policies should hide.',
  },
  SUP105: {
    title: 'Supabase policy that trusts data the user can edit',
    risk: 'The policy decides from user_metadata, but every user can change that data with one line of code in the browser. Anyone can give themselves, for example, the admin role.',
  },
  SUP106: {
    title: 'Supabase policy that only checks the login',
    risk: 'The policy checks that the user is logged in, not that the row is theirs. Signing up is enough to change or delete everyone else\'s data.',
  },
  FIR101: {
    title: 'Firebase rules in "test mode"',
    risk: 'The rules let anyone read and write until a certain date: it is the trial setup Firebase creates. Until it expires the database is open to everyone; after that, the app stops working.',
  },
  FIR102: {
    title: 'Firebase rule that allows writing everywhere',
    risk: 'The rule with {document=**} applies to every document in every collection. Allowing writes there makes the conditions written for individual collections useless, because in Firebase one rule that says yes is enough.',
  },
  FIR103: {
    title: 'Firebase rule that trusts any logged-in user',
    risk: 'The rule only checks that the user is logged in, not who they are. Anyone who creates an account on your app (often just an email) can read or change everyone\'s data.',
  },
  WEB001: {
    title: '.env file downloadable from the site',
    risk: 'Anyone can download the .env file from your site by typing its address. It usually holds keys and passwords, which an attacker uses right away to get into your services.',
  },
  WEB002: {
    title: '.git folder downloadable from the site',
    risk: 'The .git folder can be downloaded from your site. With free tools anyone can rebuild all your source code, history included, along with any forgotten secrets.',
  },
  WEB003: {
    title: 'Public config.json with sensitive data',
    risk: 'The config.json file can be downloaded by anyone and contains fields that look like keys or passwords. An attacker can use them to access the connected services.',
  },
  WEB004: {
    title: 'Secret in the site\'s JavaScript',
    risk: 'The JavaScript your visitors download contains a secret key. Anyone who opens the site can find it with the developer tools and use it in your name.',
  },
  WEB005: {
    title: 'Public source map on the site',
    risk: 'The site publishes its source maps, which let anyone rebuild the original source code of the frontend. They make it much easier to look for weak spots.',
  },
  WEB010: {
    title: 'Content-Security-Policy is missing',
    risk: 'Without a CSP the browser runs any script that ends up in the page. If an attacker manages to inject code (for example in an unfiltered comment), they can steal sessions and user data.',
  },
  WEB011: {
    title: 'HSTS (Strict-Transport-Security) is missing',
    risk: 'Without HSTS the browser agrees to open the site without encryption. On public Wi-Fi an attacker can push the user to the unprotected version and read or change what they send.',
  },
  WEB012: {
    title: 'The site can be framed by other sites',
    risk: 'Without X-Frame-Options or frame-ancestors another site can show yours inside an invisible frame. That way it can make users click buttons without realising it (clickjacking).',
  },
  WEB013: {
    title: 'X-Content-Type-Options is missing',
    risk: 'Without this header the browser tries to guess file types. A file uploaded by users can then run as a script in your page.',
  },
  WEB014: {
    title: 'Referrer-Policy is missing',
    risk: 'Without a Referrer-Policy the full address of your pages is sent to the external sites you link to. If it contains tokens or personal data in its parameters, they reach third parties.',
  },
  WEB020: {
    title: 'Session cookie without protections',
    risk: 'The cookie that keeps users logged in lacks some protections (Secure, HttpOnly, SameSite). It can be read by injected scripts, travel over unencrypted connections or be used by other sites on the user\'s behalf.',
  },
  WEB030: {
    title: 'Invalid HTTPS certificate',
    risk: 'The browser shows a security warning and the connection is not guaranteed. Users could be talking to an impostor without noticing, and many leave the site.',
  },
  WEB031: {
    title: 'HTTPS certificate about to expire',
    risk: 'The certificate expires soon. If it is not renewed in time, browsers will show a security warning and the site will effectively be unreachable.',
  },
  ACT001: {
    title: 'Supabase table readable by anyone (verified)',
    risk: 'This is not a guess: VibeWarden actually read this table using only your site\'s public key, without logging in. Anyone can do the same from a browser and download all of it. If it is public on purpose (for example blog posts), you can ignore this.',
  },
  ACT002: {
    title: 'Firebase Realtime Database readable by anyone (verified)',
    risk: 'This is not a guess: VibeWarden actually read the database root without logging in. Anyone who knows the address, which is in your site\'s code, can download the whole database with a single request.',
  },
  ACT003: {
    title: 'Firestore collection readable by anyone (verified)',
    risk: 'This is not a guess: VibeWarden actually read documents in this collection without logging in, using only the site\'s public configuration. Anyone can download all of them. If the collection is public on purpose, you can ignore this.',
  },
};
