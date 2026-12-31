### Docker setup

1. Use [this compose as an example](../compose.yml)
2. At the start, application will print the password needed for the remote access (in the very beginning at the logs)
3. Use it from a browser or from the client application

#### In a browser

Open `https://<IP of the server>:8080` and enter the password. The browser warns about the certificate, because the server made it itself.

To log in to a website, select the account as usual. The login page is opened on the server and shown in your browser.

#### In the client application

Download client application at the releases, start it and at the settings open Remote access, type in IP and password

#### Behind a reverse proxy

- The proxy has to use HTTPS to reach PostyBirb, accept its self-signed certificate and support WebSockets.
- The files of your submissions can be opened without the password by anyone who knows their address. If the server can be reached from the internet, let the proxy ask for a login of its own.
