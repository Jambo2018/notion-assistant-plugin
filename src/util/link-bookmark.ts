function webUrl(value: string, base?: URL): URL | undefined {
	if (!value || /[\\\t\r\n]/.test(value)) return;
	try {
		const url = new URL(value, base);
		if (url.protocol === "https:" || url.protocol === "http:") return url;
	} catch {
		// A malformed field should not prevent the card from rendering.
	}
}

export function bookmarkPageUrl(value: string): URL | undefined {
	const url = value.trim();
	if (/^https?:\/\/[^/\s]/i.test(url)) return webUrl(url);
}

export function bookmarkImageUrl(value: string, page?: URL): string | undefined {
	const url = value.trim();
	// Existing cards can store inline images. Only assign them to an image element.
	if (/^data:image\/[a-z0-9][a-z0-9.+-]*[;,]/i.test(url)) return url;
	return webUrl(url, page)?.href;
}

export function generateBookMark(content: string, document: Document): HTMLDivElement {
	const fields = new Map<string, string>();
	for (const line of content.split(/\r?\n/)) {
		const separator = line.indexOf(":");
		if (separator > 0) fields.set(line.slice(0, separator).trim(), line.slice(separator + 1));
	}

	const card = document.createElement("div");
	card.className = "ta-bookmark";
	const url = fields.get("url") ?? "";
	const page = bookmarkPageUrl(url);
	if (page) {
		card.classList.add("is-clickable");
		card.onclick = () => document.defaultView?.open(page.href, "_blank", "noopener,noreferrer");
	}

	const body = card.createDiv({ cls: "ta-bookmark-content" });
	const title = fields.get("title");
	const description = fields.get("description");
	if (title) body.createDiv({ cls: "ta-bookmark-title", text: title });
	if (description) body.createDiv({ cls: "ta-bookmark-description", text: description });

	const footer = body.createDiv({ cls: "ta-bookmark-url" });
	const logo = bookmarkImageUrl(fields.get("logo") ?? "", page);
	if (logo) {
		const image = footer.createEl("img", { cls: "ta-bookmark-url-logo", attr: { alt: "" } });
		image.addEventListener("error", () => image.remove(), { once: true });
		image.src = logo;
	}
	footer.createSpan({ cls: "ta-bookmark-url-text", text: url });

	const cover = bookmarkImageUrl(fields.get("coverImg") ?? "", page);
	if (cover) {
		const preview = card.createDiv({ cls: "ta-bookmark-cover" });
		const image = preview.createEl("img", { attr: { alt: "", loading: "lazy" } });
		image.addEventListener("error", () => preview.remove(), { once: true });
		image.src = cover;
	}
	return card;
}
