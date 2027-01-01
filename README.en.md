# Zhizhu (知筑)

[简体中文](README.md) ｜ [日本語](README.ja.md) ｜ **English**

An AI assistant for use inside a company. It connects company documents and business data to an AI model, staff ask in everyday language, and any change the AI wants to make waits for a person to approve it. The interface is in English, Chinese and Japanese.

![Data table page (fictional data)](docs/screenshot.png)

## Try it in your browser first

**[Open the free trial](https://app.zhizhuai.top:8715/try?lang=en)**: no sign-up, nothing to install. Companies and customers are fictional, everyone gets their own copy, and AI is limited to 5 uses a day per person. Please do not enter real company names or personal information.

The trial is a separate version with more features and content than this repository. See [this page](https://try.zhizhuai.top/products/en/zhizhu.html) for an introduction and device requirements.

## Download and run (Windows)

1. Download **[zhizhu-windows.zip](https://github.com/zhufu0801-sudo/zhizhu-framework/releases/latest/download/zhizhu-windows.zip)**, right-click it and choose "Extract All".
2. Open the extracted folder and double-click `start.cmd`. Nothing else to install.
3. Your browser opens the first-run guide. Create the first administrator, then connect an AI model on the page (local or cloud; a cloud model needs your own API key).

If Windows shows a blue warning the first time, click "More info", then "Run anyway". On a company PC that blocks it, ask your administrator. To stop, close the black window.

Older versions are under [Releases](https://github.com/zhufu0801-sudo/zhizhu-framework/releases). The "Source code" files there are for developers.

**Mac, Linux, or running from source**: see "Run from source" below.

## What it is for

- **No more asking around for documents**: answers come from your own rules and manuals, with sources.
- **Business data in one place**: orders, stock, parts lists and ERP data.
- **The AI cannot change data on its own**: every change becomes a request, is written only after approval, and is logged.
- **People see only what they should**: role permissions apply to documents, tables and answers alike.
- **Routine work runs itself**: send new orders for approval, warn when a delivery date is near, without code.

**Who it suits**: companies that want to use AI but worry about leaks and mistakes.

## What is not included

This is a framework and starts empty. It contains no company documents, business data, sample packs, industry packs, server settings or keys.

## Run from source

You need [Node.js](https://nodejs.org/) 24 or later. No separate database is needed (it uses SQLite).

```text
git clone https://github.com/zhufu0801-sudo/zhizhu-framework
cd zhizhu-framework
npm ci
npm start
```

Open http://127.0.0.1:4321/setup and create the first administrator. Model API keys are entered on the page and stored encrypted on the server. Folder structure, tests and plugin development are described in the [Chinese README](README.md).

## Problems?

Search the [Issues](https://github.com/zhufu0801-sudo/zhizhu-framework/issues?q=is%3Aissue) first. If it is not there, open a new one and say what happened, how to reproduce it and what computer you use. Leave out customer names, phone numbers and keys.

## Questions and answers

### How is it different from a chat AI such as ChatGPT?

Zhizhu runs on your own computer or server and answers from your company’s documents and data, with sources. People only get answers from what they are allowed to see, and a person approves any change to data.

### Do company documents leave the company?

With a local model, questions and documents stay on your machine. With a cloud model, the question and the passages used to answer it go to the provider you chose. You can route them through [AI Privacy Shield](https://github.com/zhufu0801-sudo/ai-privacy-shield-framework) to replace sensitive items first, though it cannot promise to catch everything.

### Which AI models can it use?

Ollama on your own machine, and cloud services with an OpenAI-compatible API (Chat Completions or Responses), such as DeepSeek. To look up business data, the model must support tool calling.

### Which files can the document folders read?

txt, md, csv, json, pdf, docx and xlsx, plus png and jpg when that option is on. PowerPoint files are not supported yet.

### Is it free, and can I use it commercially?

Yes to both. The license is GPL-3.0: if you give a modified version to others, you must publish its source too. Cloud model providers charge separately.

## License

[GPL-3.0](LICENSE). You may use, modify and sell it. If you distribute a modified version, publish its source under GPL-3.0 too.

Third-party components keep their own licenses (see `package-lock.json`; ZXing in `plugins/erp/LICENSE-zxing.txt`).
