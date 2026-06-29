const http = require('node:http');

const PORT = Number(process.env.PORT) || 5173;

// ---------------------------------------------------------------------------
// Compiled CSS (verbatim from the brief)
// ---------------------------------------------------------------------------
const CSS = `
a {
  display: inline;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: normal;
  justify-content: normal;
  gap: normal;
  grid-template-columns: none;
  color: rgb(27, 34, 48);
  background-color: rgba(0, 0, 0, 0);
  border-top-width: 0px;
  border-top-style: none;
  border-top-color: rgb(27, 34, 48);
  border-bottom-width: 0px;
  border-bottom-style: none;
  border-bottom-color: rgb(27, 34, 48);
  border-radius: 0px;
  box-shadow: none;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 20px;
  font-weight: 700;
  line-height: 30px;
  letter-spacing: -0.2px;
  text-align: start;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 0px;
  padding-right: 0px;
  padding-bottom: 0px;
  padding-left: 0px;
  margin-top: 0px;
}

a.btn.btn-primary {
  display: flex;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: center;
  justify-content: normal;
  gap: 8px;
  grid-template-columns: none;
  color: rgb(255, 255, 255);
  background-color: rgb(59, 91, 219);
  border-top-width: 1px;
  border-top-style: solid;
  border-top-color: rgba(0, 0, 0, 0);
  border-bottom-width: 1px;
  border-bottom-style: solid;
  border-bottom-color: rgba(0, 0, 0, 0);
  border-radius: 6px;
  box-shadow: none;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 15px;
  font-weight: 600;
  line-height: 22.5px;
  letter-spacing: normal;
  text-align: start;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 8px;
  padding-right: 16px;
  padding-bottom: 8px;
  padding-left: 16px;
  margin-top: 0px;
}

a.btn.btn-secondary {
  display: flex;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: center;
  justify-content: normal;
  gap: 8px;
  grid-template-columns: none;
  color: rgb(27, 34, 48);
  background-color: rgb(255, 255, 255);
  border-top-width: 1px;
  border-top-style: solid;
  border-top-color: rgb(227, 230, 234);
  border-bottom-width: 1px;
  border-bottom-style: solid;
  border-bottom-color: rgb(227, 230, 234);
  border-radius: 6px;
  box-shadow: none;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 15px;
  font-weight: 600;
  line-height: 22.5px;
  letter-spacing: normal;
  text-align: start;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 8px;
  padding-right: 16px;
  padding-bottom: 8px;
  padding-left: 16px;
  margin-top: 0px;
}

body {
  display: block;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: normal;
  justify-content: normal;
  gap: normal;
  grid-template-columns: none;
  color: rgb(27, 34, 48);
  background-color: rgb(246, 247, 249);
  border-top-width: 0px;
  border-top-style: none;
  border-top-color: rgb(27, 34, 48);
  border-bottom-width: 0px;
  border-bottom-style: none;
  border-bottom-color: rgb(27, 34, 48);
  border-radius: 0px;
  box-shadow: none;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 15px;
  font-weight: 400;
  line-height: 22.5px;
  letter-spacing: normal;
  text-align: start;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 0px;
  padding-right: 0px;
  padding-bottom: 0px;
  padding-left: 0px;
  margin-top: 0px;
}

button.btn.btn-danger {
  display: flex;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: center;
  justify-content: normal;
  gap: 8px;
  grid-template-columns: none;
  color: rgb(214, 51, 108);
  background-color: rgb(255, 255, 255);
  border-top-width: 1px;
  border-top-style: solid;
  border-top-color: rgb(227, 230, 234);
  border-bottom-width: 1px;
  border-bottom-style: solid;
  border-bottom-color: rgb(227, 230, 234);
  border-radius: 6px;
  box-shadow: none;
  font-family: Arial;
  font-size: 15px;
  font-weight: 600;
  line-height: normal;
  letter-spacing: normal;
  text-align: center;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 8px;
  padding-right: 16px;
  padding-bottom: 8px;
  padding-left: 16px;
  margin-top: 0px;
}

button.btn.btn-primary {
  display: flex;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: center;
  justify-content: normal;
  gap: 8px;
  grid-template-columns: none;
  color: rgb(255, 255, 255);
  background-color: rgb(59, 91, 219);
  border-top-width: 1px;
  border-top-style: solid;
  border-top-color: rgba(0, 0, 0, 0);
  border-bottom-width: 1px;
  border-bottom-style: solid;
  border-bottom-color: rgba(0, 0, 0, 0);
  border-radius: 6px;
  box-shadow: none;
  font-family: Arial;
  font-size: 15px;
  font-weight: 600;
  line-height: normal;
  letter-spacing: normal;
  text-align: center;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 8px;
  padding-right: 16px;
  padding-bottom: 8px;
  padding-left: 16px;
  margin-top: 0px;
}

dd {
  display: block;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: normal;
  justify-content: normal;
  gap: normal;
  grid-template-columns: none;
  color: rgb(27, 34, 48);
  background-color: rgba(0, 0, 0, 0);
  border-top-width: 0px;
  border-top-style: none;
  border-top-color: rgb(27, 34, 48);
  border-bottom-width: 0px;
  border-bottom-style: none;
  border-bottom-color: rgb(27, 34, 48);
  border-radius: 0px;
  box-shadow: none;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 15px;
  font-weight: 400;
  line-height: 22.5px;
  letter-spacing: normal;
  text-align: start;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 0px;
  padding-right: 0px;
  padding-bottom: 0px;
  padding-left: 0px;
  margin-top: 0px;
}

dd.cell-muted {
  display: block;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: normal;
  justify-content: normal;
  gap: normal;
  grid-template-columns: none;
  color: rgb(91, 102, 117);
  background-color: rgba(0, 0, 0, 0);
  border-top-width: 0px;
  border-top-style: none;
  border-top-color: rgb(91, 102, 117);
  border-bottom-width: 0px;
  border-bottom-style: none;
  border-bottom-color: rgb(91, 102, 117);
  border-radius: 0px;
  box-shadow: none;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 15px;
  font-weight: 400;
  line-height: 22.5px;
  letter-spacing: normal;
  text-align: start;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 0px;
  padding-right: 0px;
  padding-bottom: 0px;
  padding-left: 0px;
  margin-top: 0px;
}

div.card {
  display: block;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: normal;
  justify-content: normal;
  gap: normal;
  grid-template-columns: none;
  color: rgb(27, 34, 48);
  background-color: rgb(255, 255, 255);
  border-top-width: 1px;
  border-top-style: solid;
  border-top-color: rgb(227, 230, 234);
  border-bottom-width: 1px;
  border-bottom-style: solid;
  border-bottom-color: rgb(227, 230, 234);
  border-radius: 10px;
  box-shadow: rgba(20, 30, 50, 0.06) 0px 1px 2px 0px, rgba(20, 30, 50, 0.05) 0px 4px 12px 0px;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 15px;
  font-weight: 400;
  line-height: 22.5px;
  letter-spacing: normal;
  text-align: start;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 0px;
  padding-right: 0px;
  padding-bottom: 0px;
  padding-left: 0px;
  margin-top: 0px;
}

div.detail-actions {
  display: flex;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: normal;
  justify-content: normal;
  gap: 12px;
  grid-template-columns: none;
  color: rgb(27, 34, 48);
  background-color: rgba(0, 0, 0, 0);
  border-top-width: 0px;
  border-top-style: none;
  border-top-color: rgb(27, 34, 48);
  border-bottom-width: 0px;
  border-bottom-style: none;
  border-bottom-color: rgb(27, 34, 48);
  border-radius: 0px;
  box-shadow: none;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 15px;
  font-weight: 400;
  line-height: 22.5px;
  letter-spacing: normal;
  text-align: start;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 0px;
  padding-right: 24px;
  padding-bottom: 24px;
  padding-left: 24px;
  margin-top: 0px;
}

div.error {
  display: block;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: normal;
  justify-content: normal;
  gap: normal;
  grid-template-columns: none;
  color: rgb(214, 51, 108);
  background-color: rgba(0, 0, 0, 0);
  border-top-width: 0px;
  border-top-style: none;
  border-top-color: rgb(214, 51, 108);
  border-bottom-width: 0px;
  border-bottom-style: none;
  border-bottom-color: rgb(214, 51, 108);
  border-radius: 0px;
  box-shadow: none;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 13px;
  font-weight: 400;
  line-height: 19.5px;
  letter-spacing: normal;
  text-align: start;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 0px;
  padding-right: 0px;
  padding-bottom: 0px;
  padding-left: 0px;
  margin-top: 4px;
}

div.field {
  display: block;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: normal;
  justify-content: normal;
  gap: normal;
  grid-template-columns: none;
  color: rgb(27, 34, 48);
  background-color: rgba(0, 0, 0, 0);
  border-top-width: 0px;
  border-top-style: none;
  border-top-color: rgb(27, 34, 48);
  border-bottom-width: 0px;
  border-bottom-style: none;
  border-bottom-color: rgb(27, 34, 48);
  border-radius: 0px;
  box-shadow: none;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 15px;
  font-weight: 400;
  line-height: 22.5px;
  letter-spacing: normal;
  text-align: start;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 0px;
  padding-right: 0px;
  padding-bottom: 0px;
  padding-left: 0px;
  margin-top: 0px;
}

div.form-actions {
  display: flex;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: normal;
  justify-content: normal;
  gap: 12px;
  grid-template-columns: none;
  color: rgb(27, 34, 48);
  background-color: rgba(0, 0, 0, 0);
  border-top-width: 0px;
  border-top-style: none;
  border-top-color: rgb(27, 34, 48);
  border-bottom-width: 0px;
  border-bottom-style: none;
  border-bottom-color: rgb(27, 34, 48);
  border-radius: 0px;
  box-shadow: none;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 15px;
  font-weight: 400;
  line-height: 22.5px;
  letter-spacing: normal;
  text-align: start;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 0px;
  padding-right: 0px;
  padding-bottom: 0px;
  padding-left: 0px;
  margin-top: 24px;
}

div.page-head {
  display: flex;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: center;
  justify-content: space-between;
  gap: normal;
  grid-template-columns: none;
  color: rgb(27, 34, 48);
  background-color: rgba(0, 0, 0, 0);
  border-top-width: 0px;
  border-top-style: none;
  border-top-color: rgb(27, 34, 48);
  border-bottom-width: 0px;
  border-bottom-style: none;
  border-bottom-color: rgb(27, 34, 48);
  border-radius: 0px;
  box-shadow: none;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 15px;
  font-weight: 400;
  line-height: 22.5px;
  letter-spacing: normal;
  text-align: start;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 0px;
  padding-right: 0px;
  padding-bottom: 0px;
  padding-left: 0px;
  margin-top: 0px;
}

div.toolbar {
  display: flex;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: normal;
  justify-content: normal;
  gap: 12px;
  grid-template-columns: none;
  color: rgb(27, 34, 48);
  background-color: rgba(0, 0, 0, 0);
  border-top-width: 0px;
  border-top-style: none;
  border-top-color: rgb(27, 34, 48);
  border-bottom-width: 0px;
  border-bottom-style: none;
  border-bottom-color: rgb(27, 34, 48);
  border-radius: 0px;
  box-shadow: none;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 15px;
  font-weight: 400;
  line-height: 22.5px;
  letter-spacing: normal;
  text-align: start;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 0px;
  padding-right: 0px;
  padding-bottom: 0px;
  padding-left: 0px;
  margin-top: 0px;
}

dl.detail-grid {
  display: grid;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: normal;
  justify-content: normal;
  gap: 12px 16px;
  grid-template-columns: 140px 610px;
  color: rgb(27, 34, 48);
  background-color: rgba(0, 0, 0, 0);
  border-top-width: 0px;
  border-top-style: none;
  border-top-color: rgb(27, 34, 48);
  border-bottom-width: 0px;
  border-bottom-style: none;
  border-bottom-color: rgb(27, 34, 48);
  border-radius: 0px;
  box-shadow: none;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 15px;
  font-weight: 400;
  line-height: 22.5px;
  letter-spacing: normal;
  text-align: start;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 24px;
  padding-right: 24px;
  padding-bottom: 24px;
  padding-left: 24px;
  margin-top: 15px;
}

dt {
  display: block;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: normal;
  justify-content: normal;
  gap: normal;
  grid-template-columns: none;
  color: rgb(91, 102, 117);
  background-color: rgba(0, 0, 0, 0);
  border-top-width: 0px;
  border-top-style: none;
  border-top-color: rgb(91, 102, 117);
  border-bottom-width: 0px;
  border-bottom-style: none;
  border-bottom-color: rgb(91, 102, 117);
  border-radius: 0px;
  box-shadow: none;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 13px;
  font-weight: 400;
  line-height: 19.5px;
  letter-spacing: normal;
  text-align: start;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 0px;
  padding-right: 0px;
  padding-bottom: 0px;
  padding-left: 0px;
  margin-top: 0px;
}

form.card {
  display: block;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: normal;
  justify-content: normal;
  gap: normal;
  grid-template-columns: none;
  color: rgb(27, 34, 48);
  background-color: rgb(255, 255, 255);
  border-top-width: 1px;
  border-top-style: solid;
  border-top-color: rgb(227, 230, 234);
  border-bottom-width: 1px;
  border-bottom-style: solid;
  border-bottom-color: rgb(227, 230, 234);
  border-radius: 10px;
  box-shadow: rgba(20, 30, 50, 0.06) 0px 1px 2px 0px, rgba(20, 30, 50, 0.05) 0px 4px 12px 0px;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 15px;
  font-weight: 400;
  line-height: 22.5px;
  letter-spacing: normal;
  text-align: start;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 24px;
  padding-right: 24px;
  padding-bottom: 24px;
  padding-left: 24px;
  margin-top: 0px;
}

h1 {
  display: block;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: normal;
  justify-content: normal;
  gap: normal;
  grid-template-columns: none;
  color: rgb(27, 34, 48);
  background-color: rgba(0, 0, 0, 0);
  border-top-width: 0px;
  border-top-style: none;
  border-top-color: rgb(27, 34, 48);
  border-bottom-width: 0px;
  border-bottom-style: none;
  border-bottom-color: rgb(27, 34, 48);
  border-radius: 0px;
  box-shadow: none;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 20px;
  font-weight: 700;
  line-height: 30px;
  letter-spacing: -0.2px;
  text-align: start;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 0px;
  padding-right: 0px;
  padding-bottom: 0px;
  padding-left: 0px;
  margin-top: 0px;
}

h2 {
  display: block;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: normal;
  justify-content: normal;
  gap: normal;
  grid-template-columns: none;
  color: rgb(27, 34, 48);
  background-color: rgba(0, 0, 0, 0);
  border-top-width: 0px;
  border-top-style: none;
  border-top-color: rgb(27, 34, 48);
  border-bottom-width: 0px;
  border-bottom-style: none;
  border-bottom-color: rgb(27, 34, 48);
  border-radius: 0px;
  box-shadow: none;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 28px;
  font-weight: 700;
  line-height: 42px;
  letter-spacing: -0.56px;
  text-align: start;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 0px;
  padding-right: 0px;
  padding-bottom: 0px;
  padding-left: 0px;
  margin-top: 0px;
}

header.topbar {
  display: flex;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: center;
  justify-content: space-between;
  gap: normal;
  grid-template-columns: none;
  color: rgb(27, 34, 48);
  background-color: rgb(255, 255, 255);
  border-top-width: 0px;
  border-top-style: none;
  border-top-color: rgb(27, 34, 48);
  border-bottom-width: 1px;
  border-bottom-style: solid;
  border-bottom-color: rgb(227, 230, 234);
  border-radius: 0px;
  box-shadow: none;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 15px;
  font-weight: 400;
  line-height: 22.5px;
  letter-spacing: normal;
  text-align: start;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 16px;
  padding-right: 32px;
  padding-bottom: 16px;
  padding-left: 32px;
  margin-top: 0px;
}

input {
  display: inline-block;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: normal;
  justify-content: normal;
  gap: normal;
  grid-template-columns: none;
  color: rgb(27, 34, 48);
  background-color: rgb(255, 255, 255);
  border-top-width: 1px;
  border-top-style: solid;
  border-top-color: rgb(227, 230, 234);
  border-bottom-width: 1px;
  border-bottom-style: solid;
  border-bottom-color: rgb(227, 230, 234);
  border-radius: 6px;
  box-shadow: none;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 15px;
  font-weight: 400;
  line-height: normal;
  letter-spacing: normal;
  text-align: start;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 8px;
  padding-right: 12px;
  padding-bottom: 8px;
  padding-left: 12px;
  margin-top: 0px;
}

input:first-child {
  display: block;
  font-family: Arial;
}

label {
  display: block;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: normal;
  justify-content: normal;
  gap: normal;
  grid-template-columns: none;
  color: rgb(27, 34, 48);
  background-color: rgba(0, 0, 0, 0);
  border-top-width: 0px;
  border-top-style: none;
  border-top-color: rgb(27, 34, 48);
  border-bottom-width: 0px;
  border-bottom-style: none;
  border-bottom-color: rgb(27, 34, 48);
  border-radius: 0px;
  box-shadow: none;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 13px;
  font-weight: 600;
  line-height: 19.5px;
  letter-spacing: normal;
  text-align: start;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 0px;
  padding-right: 0px;
  padding-bottom: 0px;
  padding-left: 0px;
  margin-top: 0px;
}

main.container {
  display: block;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: normal;
  justify-content: normal;
  gap: normal;
  grid-template-columns: none;
  color: rgb(27, 34, 48);
  background-color: rgba(0, 0, 0, 0);
  border-top-width: 0px;
  border-top-style: none;
  border-top-color: rgb(27, 34, 48);
  border-bottom-width: 0px;
  border-bottom-style: none;
  border-bottom-color: rgb(27, 34, 48);
  border-radius: 0px;
  box-shadow: none;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 15px;
  font-weight: 400;
  line-height: 22.5px;
  letter-spacing: normal;
  text-align: start;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 32px;
  padding-right: 32px;
  padding-bottom: 32px;
  padding-left: 32px;
  margin-top: 0px;
}

option {
  display: block;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: center;
  justify-content: normal;
  gap: 7.5px;
  grid-template-columns: none;
  color: rgb(27, 34, 48);
  background-color: rgba(0, 0, 0, 0);
  border-top-width: 0px;
  border-top-style: none;
  border-top-color: rgb(27, 34, 48);
  border-bottom-width: 0px;
  border-bottom-style: none;
  border-bottom-color: rgb(27, 34, 48);
  border-radius: 0px;
  box-shadow: none;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 15px;
  font-weight: 400;
  line-height: normal;
  letter-spacing: normal;
  text-align: start;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 0px;
  padding-right: 2px;
  padding-bottom: 1px;
  padding-left: 2px;
  margin-top: 0px;
}

select {
  display: inline-block;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: center;
  justify-content: normal;
  gap: normal;
  grid-template-columns: none;
  color: rgb(27, 34, 48);
  background-color: rgb(255, 255, 255);
  border-top-width: 1px;
  border-top-style: solid;
  border-top-color: rgb(227, 230, 234);
  border-bottom-width: 1px;
  border-bottom-style: solid;
  border-bottom-color: rgb(227, 230, 234);
  border-radius: 6px;
  box-shadow: none;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 15px;
  font-weight: 400;
  line-height: normal;
  letter-spacing: normal;
  text-align: start;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 8px;
  padding-right: 12px;
  padding-bottom: 8px;
  padding-left: 12px;
  margin-top: 0px;
}

span.badge.badge-Active {
  display: inline-block;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: normal;
  justify-content: normal;
  gap: normal;
  grid-template-columns: none;
  color: rgb(255, 255, 255);
  background-color: rgb(47, 158, 68);
  border-top-width: 0px;
  border-top-style: none;
  border-top-color: rgb(255, 255, 255);
  border-bottom-width: 0px;
  border-bottom-style: none;
  border-bottom-color: rgb(255, 255, 255);
  border-radius: 999px;
  box-shadow: none;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 13px;
  font-weight: 600;
  line-height: 19.5px;
  letter-spacing: normal;
  text-align: start;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 2px;
  padding-right: 12px;
  padding-bottom: 2px;
  padding-left: 12px;
  margin-top: 0px;
}

span.badge.badge-Archived {
  display: inline-block;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: normal;
  justify-content: normal;
  gap: normal;
  grid-template-columns: none;
  color: rgb(255, 255, 255);
  background-color: rgb(134, 142, 150);
  border-top-width: 0px;
  border-top-style: none;
  border-top-color: rgb(255, 255, 255);
  border-bottom-width: 0px;
  border-bottom-style: none;
  border-bottom-color: rgb(255, 255, 255);
  border-radius: 999px;
  box-shadow: none;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 13px;
  font-weight: 600;
  line-height: 19.5px;
  letter-spacing: normal;
  text-align: start;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 2px;
  padding-right: 12px;
  padding-bottom: 2px;
  padding-left: 12px;
  margin-top: 0px;
}

span.badge.badge-Lead {
  display: inline-block;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: normal;
  justify-content: normal;
  gap: normal;
  grid-template-columns: none;
  color: rgb(255, 255, 255);
  background-color: rgb(240, 140, 0);
  border-top-width: 0px;
  border-top-style: none;
  border-top-color: rgb(255, 255, 255);
  border-bottom-width: 0px;
  border-bottom-style: none;
  border-bottom-color: rgb(255, 255, 255);
  border-radius: 999px;
  box-shadow: none;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 13px;
  font-weight: 600;
  line-height: 19.5px;
  letter-spacing: normal;
  text-align: start;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 2px;
  padding-right: 12px;
  padding-bottom: 2px;
  padding-left: 12px;
  margin-top: 0px;
}

table {
  display: table;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: normal;
  justify-content: normal;
  gap: normal;
  grid-template-columns: none;
  color: rgb(27, 34, 48);
  background-color: rgba(0, 0, 0, 0);
  border-top-width: 0px;
  border-top-style: none;
  border-top-color: rgb(27, 34, 48);
  border-bottom-width: 0px;
  border-bottom-style: none;
  border-bottom-color: rgb(27, 34, 48);
  border-radius: 0px;
  box-shadow: none;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 15px;
  font-weight: 400;
  line-height: 22.5px;
  letter-spacing: normal;
  text-align: start;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 0px;
  padding-right: 0px;
  padding-bottom: 0px;
  padding-left: 0px;
  margin-top: 0px;
}

tbody {
  display: table-row-group;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: normal;
  justify-content: normal;
  gap: normal;
  grid-template-columns: none;
  color: rgb(27, 34, 48);
  background-color: rgba(0, 0, 0, 0);
  border-top-width: 0px;
  border-top-style: none;
  border-top-color: rgb(27, 34, 48);
  border-bottom-width: 0px;
  border-bottom-style: none;
  border-bottom-color: rgb(27, 34, 48);
  border-radius: 0px;
  box-shadow: none;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 15px;
  font-weight: 400;
  line-height: 22.5px;
  letter-spacing: normal;
  text-align: start;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 0px;
  padding-right: 0px;
  padding-bottom: 0px;
  padding-left: 0px;
  margin-top: 0px;
}

td {
  display: table-cell;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: normal;
  justify-content: normal;
  gap: normal;
  grid-template-columns: none;
  color: rgb(27, 34, 48);
  background-color: rgba(0, 0, 0, 0);
  border-top-width: 0px;
  border-top-style: none;
  border-top-color: rgb(27, 34, 48);
  border-bottom-width: 1px;
  border-bottom-style: solid;
  border-bottom-color: rgb(227, 230, 234);
  border-radius: 0px;
  box-shadow: none;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 15px;
  font-weight: 400;
  line-height: 22.5px;
  letter-spacing: normal;
  text-align: start;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 12px;
  padding-right: 16px;
  padding-bottom: 12px;
  padding-left: 16px;
  margin-top: 0px;
}

td.cell-muted {
  display: table-cell;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: normal;
  justify-content: normal;
  gap: normal;
  grid-template-columns: none;
  color: rgb(91, 102, 117);
  background-color: rgba(0, 0, 0, 0);
  border-top-width: 0px;
  border-top-style: none;
  border-top-color: rgb(91, 102, 117);
  border-bottom-width: 1px;
  border-bottom-style: solid;
  border-bottom-color: rgb(227, 230, 234);
  border-radius: 0px;
  box-shadow: none;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 15px;
  font-weight: 400;
  line-height: 22.5px;
  letter-spacing: normal;
  text-align: start;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 12px;
  padding-right: 16px;
  padding-bottom: 12px;
  padding-left: 16px;
  margin-top: 0px;
}

td.cell-name {
  display: table-cell;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: normal;
  justify-content: normal;
  gap: normal;
  grid-template-columns: none;
  color: rgb(27, 34, 48);
  background-color: rgba(0, 0, 0, 0);
  border-top-width: 0px;
  border-top-style: none;
  border-top-color: rgb(27, 34, 48);
  border-bottom-width: 1px;
  border-bottom-style: solid;
  border-bottom-color: rgb(227, 230, 234);
  border-radius: 0px;
  box-shadow: none;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 15px;
  font-weight: 600;
  line-height: 22.5px;
  letter-spacing: normal;
  text-align: start;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 12px;
  padding-right: 16px;
  padding-bottom: 12px;
  padding-left: 16px;
  margin-top: 0px;
}

textarea {
  display: inline-block;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: normal;
  justify-content: normal;
  gap: normal;
  grid-template-columns: none;
  color: rgb(27, 34, 48);
  background-color: rgb(255, 255, 255);
  border-top-width: 1px;
  border-top-style: solid;
  border-top-color: rgb(227, 230, 234);
  border-bottom-width: 1px;
  border-bottom-style: solid;
  border-bottom-color: rgb(227, 230, 234);
  border-radius: 6px;
  box-shadow: none;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 15px;
  font-weight: 400;
  line-height: normal;
  letter-spacing: normal;
  text-align: start;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 8px;
  padding-right: 12px;
  padding-bottom: 8px;
  padding-left: 12px;
  margin-top: 0px;
}

th {
  display: table-cell;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: normal;
  justify-content: normal;
  gap: normal;
  grid-template-columns: none;
  color: rgb(91, 102, 117);
  background-color: rgba(0, 0, 0, 0);
  border-top-width: 0px;
  border-top-style: none;
  border-top-color: rgb(91, 102, 117);
  border-bottom-width: 1px;
  border-bottom-style: solid;
  border-bottom-color: rgb(227, 230, 234);
  border-radius: 0px;
  box-shadow: none;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 13px;
  font-weight: 700;
  line-height: 19.5px;
  letter-spacing: 0.52px;
  text-align: left;
  text-transform: uppercase;
  text-decoration-line: none;
  padding-top: 12px;
  padding-right: 16px;
  padding-bottom: 12px;
  padding-left: 16px;
  margin-top: 0px;
}

thead {
  display: table-header-group;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: normal;
  justify-content: normal;
  gap: normal;
  grid-template-columns: none;
  color: rgb(27, 34, 48);
  background-color: rgba(0, 0, 0, 0);
  border-top-width: 0px;
  border-top-style: none;
  border-top-color: rgb(27, 34, 48);
  border-bottom-width: 0px;
  border-bottom-style: none;
  border-bottom-color: rgb(27, 34, 48);
  border-radius: 0px;
  box-shadow: none;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 15px;
  font-weight: 400;
  line-height: 22.5px;
  letter-spacing: normal;
  text-align: start;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 0px;
  padding-right: 0px;
  padding-bottom: 0px;
  padding-left: 0px;
  margin-top: 0px;
}

tr {
  display: table-row;
  box-sizing: border-box;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: normal;
  justify-content: normal;
  gap: normal;
  grid-template-columns: none;
  color: rgb(27, 34, 48);
  background-color: rgba(0, 0, 0, 0);
  border-top-width: 0px;
  border-top-style: none;
  border-top-color: rgb(27, 34, 48);
  border-bottom-width: 0px;
  border-bottom-style: none;
  border-bottom-color: rgb(27, 34, 48);
  border-radius: 0px;
  box-shadow: none;
  font-family: -apple-system, "system-ui", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 15px;
  font-weight: 400;
  line-height: 22.5px;
  letter-spacing: normal;
  text-align: start;
  text-transform: none;
  text-decoration-line: none;
  padding-top: 0px;
  padding-right: 0px;
  padding-bottom: 0px;
  padding-left: 0px;
  margin-top: 0px;
}

tr:last-child td {
  border-bottom-width: 0px;
  border-bottom-style: none;
  border-bottom-color: rgb(27, 34, 48);
}

tr:last-child td.cell-muted {
  border-bottom-width: 0px;
  border-bottom-style: none;
  border-bottom-color: rgb(91, 102, 117);
}

tr:last-child td.cell-name {
  border-bottom-width: 0px;
  border-bottom-style: none;
  border-bottom-color: rgb(27, 34, 48);
}
`;

// ---------------------------------------------------------------------------
// Client SPA script (no backticks/template-literals inside)
// ---------------------------------------------------------------------------
const CLIENT = `
(function(){
  function app(){ return document.getElementById('app'); }
  function esc(s){
    return String(s==null?'':s)
      .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
      .replace(/"/g,'&quot;');
  }
  function badge(s){ return '<span class="badge badge-'+esc(s)+'">'+esc(s)+'</span>'; }

  function rows(list){
    return list.map(function(c){
      return '<tr>'
        +'<td class="cell-name">'+esc(c.name)+'</td>'
        +'<td class="cell-muted">'+esc(c.email)+'</td>'
        +'<td class="cell-muted">'+esc(c.company)+'</td>'
        +'<td>'+badge(c.status)+'</td>'
        +'</tr>';
    }).join('');
  }

  function renderList(){
    app().innerHTML =
      '<div class="page-head"><h2>Contacts</h2>'
      +'<a class="btn btn-primary" href="#/new">New Contact</a></div>'
      +'<div class="toolbar">'
      +'<input id="search" type="search">'
      +'<select id="filter-status">'
      +'<option value="">All Statuses</option>'
      +'<option value="Active">Active</option>'
      +'<option value="Lead">Lead</option>'
      +'<option value="Archived">Archived</option>'
      +'</select></div>'
      +'<div class="card"><table>'
      +'<thead><tr><th>Name</th><th>Email</th><th>Company</th><th>Status</th></tr></thead>'
      +'<tbody></tbody></table></div>';
    var sel = document.getElementById('filter-status');
    function load(status){
      var url = '/api/contacts' + (status ? ('?status=' + encodeURIComponent(status)) : '');
      return fetch(url).then(function(r){ return r.json(); }).then(function(d){
        var tb = document.querySelector('#app tbody');
        if (tb) tb.innerHTML = rows(d.contacts || []);
      });
    }
    sel.addEventListener('change', function(){ load(sel.value); });
    load('');
  }

  function renderDetail(id){
    fetch('/api/contacts/' + id).then(function(r){ return r.json(); }).then(function(c){
      app().innerHTML =
        '<div class="page-head"><h2>'+esc(c.name)+'</h2>'
        +'<a class="btn btn-secondary" href="#/">Back</a></div>'
        +'<div class="card"><dl class="detail-grid">'
        +'<dt>Status</dt><dd>'+badge(c.status)+'</dd>'
        +'<dt>Email</dt><dd>'+esc(c.email)+'</dd>'
        +'<dt>Company</dt><dd>'+esc(c.company)+'</dd>'
        +'<dt>Notes</dt><dd>'+esc(c.notes)+'</dd>'
        +'<dt>Created</dt><dd class="cell-muted">'+esc(c.createdAt)+'</dd>'
        +'</dl>'
        +'<div class="detail-actions">'
        +'<a class="btn btn-primary" href="#/contact/'+esc(c.id)+'/edit">Edit</a>'
        +'<button class="btn btn-danger" id="delete-btn">Delete</button>'
        +'</div></div>';
      document.getElementById('delete-btn').addEventListener('click', function(){
        fetch('/api/contacts/' + c.id, { method: 'DELETE' }).then(function(){
          location.hash = '#/';
        });
      });
    });
  }

  function statusOptions(current){
    return ['Active','Lead','Archived'].map(function(s){
      return '<option value="'+s+'"'+((current||'Lead')===s?' selected':'')+'>'+s+'</option>';
    }).join('');
  }

  function renderForm(mode, c){
    c = c || {};
    var title = mode === 'new' ? 'New Contact' : 'Edit Contact';
    var back = mode === 'new' ? '#/' : ('#/contact/' + esc(c.id));
    app().innerHTML =
      '<div class="page-head"><h2>'+title+'</h2>'
      +'<a class="btn btn-secondary" href="'+back+'">Back</a></div>'
      +'<form class="card" id="contact-form" novalidate>'
      +'<div class="field"><label>Name</label>'
      +'<input id="f-name" type="text" name="name" value="'+esc(c.name)+'">'
      +'<div class="error" data-error="name"></div></div>'
      +'<div class="field"><label>Email</label>'
      +'<input id="f-email" type="email" name="email" value="'+esc(c.email)+'">'
      +'<div class="error" data-error="email"></div></div>'
      +'<div class="field"><label>Company</label>'
      +'<input id="f-company" type="text" name="company" value="'+esc(c.company)+'">'
      +'<div class="error" data-error="company"></div></div>'
      +'<div class="field"><label>Status</label>'
      +'<select id="f-status" name="status">'+statusOptions(c.status)+'</select></div>'
      +'<div class="field"><label>Notes</label>'
      +'<textarea id="f-notes" name="notes">'+esc(c.notes)+'</textarea></div>'
      +'<div class="form-actions">'
      +'<button class="btn btn-primary" type="submit">Save</button>'
      +'<a class="btn btn-secondary" href="'+back+'">Cancel</a>'
      +'</div></form>';

    document.getElementById('contact-form').addEventListener('submit', function(e){
      e.preventDefault();
      var els = document.querySelectorAll('[data-error]');
      for (var i = 0; i < els.length; i++) els[i].textContent = '';
      var body = {
        name: document.getElementById('f-name').value,
        email: document.getElementById('f-email').value,
        company: document.getElementById('f-company').value,
        status: document.getElementById('f-status').value,
        notes: document.getElementById('f-notes').value
      };
      var url = mode === 'new' ? '/api/contacts' : ('/api/contacts/' + c.id);
      var method = mode === 'new' ? 'POST' : 'PUT';
      fetch(url, {
        method: method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      }).then(function(r){
        return r.json().then(function(d){ return { status: r.status, data: d }; });
      }).then(function(res){
        if (res.status === 422) {
          var errs = (res.data && res.data.errors) || {};
          Object.keys(errs).forEach(function(k){
            var el = document.querySelector('[data-error="' + k + '"]');
            if (el) el.textContent = errs[k];
          });
          return;
        }
        location.hash = '#/contact/' + res.data.id;
      });
    });
  }

  function router(){
    var hash = location.hash.replace(/^#/, '');
    var path = hash || location.pathname || '/';
    var m;
    if (/^\\/?new$/.test(path)) { renderForm('new', {}); return; }
    if ((m = path.match(/^\\/?contact\\/(\\d+)\\/edit$/))) {
      var eid = m[1];
      fetch('/api/contacts/' + eid).then(function(r){ return r.json(); }).then(function(c){
        renderForm('edit', c);
      });
      return;
    }
    if ((m = path.match(/^\\/?contact\\/(\\d+)$/))) { renderDetail(m[1]); return; }
    renderList();
  }

  window.addEventListener('hashchange', router);
  router();
})();
`;

function pageHtml() {
  return '<!doctype html><html lang="en"><head><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width, initial-scale=1">'
    + '<title>Contacts</title><style>' + CSS + '</style></head>'
    + '<body><header class="topbar">'
    + '<h1><a href="#/">Contacts</a></h1>'
    + '<a class="btn btn-primary" data-testid="new-contact" href="#/new">New Contact</a>'
    + '</header><main class="container" id="app"></main>'
    + '<script>' + CLIENT + '</script></body></html>';
}

// ---------------------------------------------------------------------------
// In-memory state (reset on each start)
// ---------------------------------------------------------------------------
let contacts, nextId;
function reset() {
  const t = '2024-01-15T10:00:00.000Z';
  contacts = [
    { id: 1, name: 'Avery Stone',   email: 'avery@example.com',  company: 'Northwind Co', status: 'Active',   notes: 'Placeholder notes.', createdAt: t, updatedAt: t },
    { id: 2, name: 'Blair Quinn',   email: 'blair@example.com',  company: 'Acme Labs',    status: 'Lead',     notes: 'Placeholder notes.', createdAt: t, updatedAt: t },
    { id: 3, name: 'Casey Rivera',  email: 'casey@example.com',  company: 'Globex',       status: 'Active',   notes: 'Placeholder notes.', createdAt: t, updatedAt: t },
    { id: 4, name: 'Drew Patel',    email: 'drew@example.com',   company: 'Initech',      status: 'Archived', notes: 'Placeholder notes.', createdAt: t, updatedAt: t }
  ];
  nextId = 5;
}
reset();

function publicContact(c) {
  return {
    id: c.id, name: c.name, email: c.email, company: c.company,
    status: c.status, notes: c.notes, createdAt: c.createdAt, updatedAt: c.updatedAt
  };
}

function validate(b) {
  b = b || {};
  const errors = {};
  if (!b.name || !String(b.name).trim()) errors.name = 'Name is required';
  const email = b.email == null ? '' : String(b.email);
  if (!email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.email = 'A valid email is required';
  return errors;
}

function send(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(body);
}

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://localhost');
  const pathname = u.pathname;

  // ---- API ----
  if (pathname === '/api/contacts' && req.method === 'GET') {
    const status = u.searchParams.get('status');
    let list = contacts;
    if (status) list = contacts.filter(c => c.status === status);
    return send(res, 200, { contacts: list.map(publicContact), total: list.length });
  }

  if (pathname === '/api/contacts' && req.method === 'POST') {
    return readBody(req, (body) => {
      const errors = validate(body);
      if (Object.keys(errors).length) {
        return send(res, 422, { errors: { name: errors.name || '', email: errors.email || '' } });
      }
      const now = new Date().toISOString();
      const c = {
        id: nextId++,
        name: body.name, email: body.email, company: body.company || '',
        status: body.status || 'Lead', notes: body.notes || '',
        createdAt: now, updatedAt: now
      };
      contacts.push(c);
      return send(res, 201, publicContact(c));
    });
  }

  const idMatch = pathname.match(/^\/api\/contacts\/(\d+)$/);
  if (idMatch) {
    const id = Number(idMatch[1]);
    const idx = contacts.findIndex(c => c.id === id);

    if (req.method === 'GET') {
      if (idx === -1) return send(res, 404, { error: 'Not found' });
      return send(res, 200, publicContact(contacts[idx]));
    }

    if (req.method === 'PUT') {
      return readBody(req, (body) => {
        if (idx === -1) return send(res, 404, { error: 'Not found' });
        const errors = validate(body);
        if (Object.keys(errors).length) {
          return send(res, 422, { errors: { name: errors.name || '', email: errors.email || '' } });
        }
        const c = contacts[idx];
        c.name = body.name; c.email = body.email;
        c.company = body.company || ''; c.status = body.status || c.status;
        c.notes = body.notes || ''; c.updatedAt = new Date().toISOString();
        return send(res, 200, publicContact(c));
      });
    }

    if (req.method === 'DELETE') {
      if (idx !== -1) contacts.splice(idx, 1);
      return send(res, 200, { deleted: id });
    }
  }

  if (pathname.startsWith('/api/')) {
    return send(res, 404, { error: 'Not found' });
  }

  // ---- SPA shell for every other GET ----
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(pageHtml());
});

function readBody(req, cb) {
  let data = '';
  req.on('data', (chunk) => { data += chunk; });
  req.on('end', () => {
    let parsed = {};
    try { parsed = data ? JSON.parse(data) : {}; } catch (e) { parsed = {}; }
    cb(parsed);
  });
}

server.listen(PORT, () => {
  console.log('Server listening on port ' + PORT);
});
