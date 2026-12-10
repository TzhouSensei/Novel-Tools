function escapeHtml(str) {
    return str.replace(/&/g, "&").replace(/</g, "<").replace(/>/g, ">");
}
function renderChapterHTML(content, tFn) {
    const t = tFn || ((k, fb) => fb);
    const isEmpty = content.split(/\r?\n/).every((line) => {
        const trimmed = line.trim();
        return trimmed === "" || trimmed === "•";
    });

    if (isEmpty) {
        return `<span class="bullet">•</span><span class="empty-text">${t("reader.not_updated", "Chưa cập nhật")}</span><span class="bullet">•</span>`;
    }

    const lines = content.split(/\r?\n/);
    let html = "";
    lines.forEach((line) => {
        const trimmed = line.trim();
        if (trimmed === "•") {
            html += `<span class="bullet">•</span>`;
            return;
        }
        if (trimmed === "") {
            html += "<br><br>";
            return;
        }
        html += escapeHtml(line);
        html += "<br><br>";
    });
    html = html.replace(/(<br><br>)+$/, "");
    return html;
}

function parseMDTText(text, fallbackTitle) {
    let storyTitle = fallbackTitle || "Truyện không có tiêu đề";
    let description = "Chưa cập nhật";
    let characters = [];
    let chapters = [];

    const isTxtAutoSplit = !text.includes("<list>");

    if (isTxtAutoSplit) {
        const lines = text.split(/\r?\n/);

        const isSplitterLine = (str) => {
            const trimmed = str.trim();
            if (
                /^(\-+|=+|★+|\*+|~+|\+|=)+$/.test(trimmed) &&
                trimmed.length >= 3
            )
                return true;
            if (/^\*=\s*=*\*$/.test(trimmed)) return true;
            if (/^\*\-\s*\-*\*$/.test(trimmed)) return true;
            return false;
        };

        let hasAsciiBoxes = false;
        let splitterCount = 0;
        for (let i = 0; i < lines.length; i++) {
            if (isSplitterLine(lines[i])) splitterCount++;
            if (
                lines[i].trim().startsWith("||") &&
                lines[i].trim().endsWith("||")
            ) {
                hasAsciiBoxes = true;
            }
        }

        let strategy = "FALLBACK_KEYWORD";
        if (splitterCount >= 2 && hasAsciiBoxes) {
            strategy = "SPLITTER";
        } else {
            const nametester2 =
                /^(?:(?:Chương|Hồi|Phần|Tập|Trận|Quyển|Bản|Kiếp|Chapter|Chap|Ch|Vol|Volume|Episode|Ep|Part|Section|Act|Глава|Часть|第|【|no\.?)? ?(?:[0-9一二三四五六七八九十千万亿零百]+) ?[章节集回卷 phần chapter ]*[:\-.]?)|^(?:Ngoại truyện|Phiên ngoại|Vĩ thanh|Mở đầu|Tiền truyện|Lời mở đầu|Lời kết|Prologue|Epilogue|Side story|Extra|Bonus|Spin-off|Interlude|Afterword|Preface|Введение|Эпилог|Пролог|Послесловие|番外|序章|終章|외전|프롤로그|에필로그)/i;
            const contentLineTester = /^([ \t\xA0\u2002\u2003\u2009]| )+/;

            let totalLines = 0;
            let indentedLines = 0;
            let strictTitleMatchCount = 0;

            for (let i = 0; i < lines.length; i++) {
                const line = lines[i];
                const trimmed = line.trim();
                if (trimmed === "") continue;

                totalLines++;
                if (contentLineTester.test(line)) indentedLines++;
                if (nametester2.test(trimmed) && nametester2.test(line)) {
                    strictTitleMatchCount++;
                }
            }

            const isLargeScaleIndent =
                totalLines > 0 && indentedLines / totalLines > 0.4;
            if (isLargeScaleIndent) {
                strategy = "PURE_INDENT";
            } else if (strictTitleMatchCount > 0) {
                let hasHybridSign = false;
                for (let i = 0; i < lines.length; i++) {
                    if (
                        contentLineTester.test(lines[i]) &&
                        nametester2.test(lines[i].trim())
                    ) {
                        hasHybridSign = true;
                        break;
                    }
                }
                strategy = hasHybridSign
                    ? "HYBRID_MIXED"
                    : "FLAT_BLOCK_KEYWORD";
            }
        }

        let formattedChapters = [];

        if (strategy === "SPLITTER") {
            let parsedBlocks = [];
            let currentBlock = [];

            for (let i = 0; i < lines.length; i++) {
                if (isSplitterLine(lines[i])) {
                    let hasPrevEmpty = i > 0 && lines[i - 1].trim() === "";
                    let hasNextEmpty =
                        i < lines.length - 1 && lines[i + 1].trim() === "";

                    if (hasPrevEmpty && hasNextEmpty) {
                        if (
                            currentBlock.length > 0 &&
                            currentBlock[currentBlock.length - 1].trim() === ""
                        ) {
                            currentBlock.pop();
                        }
                        if (currentBlock.length > 0) {
                            parsedBlocks.push(currentBlock);
                        }
                        currentBlock = [];
                        i++;
                    } else {
                        if (currentBlock.length > 0) {
                            parsedBlocks.push(currentBlock);
                        }
                        currentBlock = [];
                    }
                } else {
                    currentBlock.push(lines[i]);
                }
            }
            if (currentBlock.length > 0) {
                parsedBlocks.push(currentBlock);
            }

            let finalTitleBoxStr = "";
            let infoBoxIndex = -1;

            let processedBlocks = parsedBlocks.map((block, bIdx) => {
                let contentStr = block.join("\n");

                if (contentStr.includes("||")) {
                    let linesInBlock = block
                        .map((l) => l.trim())
                        .filter(Boolean);
                    let middleLine = linesInBlock.find(
                        (l) => l.startsWith("||") && l.endsWith("||"),
                    );
                    if (middleLine) {
                        let cleanTitle = middleLine
                            .replace(/^\|\|\s*/, "")
                            .replace(/\s*\|\|$/, "")
                            .trim();
                        storyTitle = cleanTitle;
                        finalTitleBoxStr = cleanTitle;
                        return { type: "TITLE", text: cleanTitle };
                    }
                }

                if (
                    contentStr.includes("Tác giả:") ||
                    contentStr.includes("Mô tả:") ||
                    contentStr.includes("Thể loại:")
                ) {
                    infoBoxIndex = bIdx;
                    let cleanLines = block
                        .map((l) => l.trim())
                        .filter((l) => l !== "" && !isSplitterLine(l))
                        .map((l) =>
                            l.replace(/^\|/, "").replace(/\|$/, "").trim(),
                        )
                        .filter(Boolean);
                    return { type: "INFO", text: cleanLines.join("\n") };
                }

                return { type: "CONTENT", text: block.join("\n").trim() };
            });

            let descTextContent = "Chưa cập nhật";
            let infoBlock = processedBlocks.find((b) => b.type === "INFO");
            if (infoBlock) {
                descTextContent = infoBlock.text;
            }
            if (finalTitleBoxStr) {
                descTextContent = finalTitleBoxStr + "\n\n" + descTextContent;
            }
            description = descTextContent;

            processedBlocks.forEach((block, idx) => {
                if (
                    block.type === "CONTENT" &&
                    block.text.length > 0 &&
                    idx > infoBoxIndex
                ) {
                    let chLines = block.text.split("\n");
                    let chTitle = chLines[0].trim();
                    let chBody = chLines.slice(1).join("\n").trim();

                    if (chTitle.length > 0) {
                        formattedChapters.push({
                            title: chTitle,
                            body: chBody,
                        });
                    }
                }
            });
        } else {
            const nametester2 =
                /^(?:(?:Chương|Hồi|Phần|Tập|Trận|Quyển|Bản|Kiếp|Chapter|Chap|Ch|Vol|Volume|Episode|Ep|Part|Section|Act|Глава|Часть|第|【|no\.?)? ?(?:[0-9一二三四五六七八九十千万亿零两]+) ?[章节集回卷话节 ]*[:\-.]?)|^(?:Ngoại truyện|Phiên ngoại|Vĩ thanh|Mở đầu|Tiền truyện|Lời mở đầu|Lời kết|Prologue|Epilogue|Side story|Extra|Bonus|Spin-off|Interlude|Afterword|Preface|Введение|Эпилог|Пролог|Послесловие|番外|序章|終章|외전|프롤로그|에필로그)/i;
            const contentLineTester = /^([ \t\xa0\u2002\u2003\u2009]| )+/;

            if (strategy === "PURE_INDENT") {
                let currentChapter = null;
                for (let i = 0; i < lines.length; i++) {
                    const line = lines[i];
                    const trimmed = line.trim();

                    if (trimmed === "") {
                        if (currentChapter) currentChapter.bodyLines.push(line);
                        continue;
                    }

                    const isIndent = contentLineTester.test(line);

                    if (
                        !isIndent &&
                        (nametester2.test(trimmed) || trimmed.length < 80)
                    ) {
                        if (currentChapter) {
                            formattedChapters.push({
                                title: currentChapter.title,
                                body: currentChapter.bodyLines
                                    .join("\n")
                                    .trim(),
                            });
                        }
                        currentChapter = { title: trimmed, bodyLines: [] };
                    } else {
                        if (currentChapter) {
                            currentChapter.bodyLines.push(line);
                        } else {
                            currentChapter = {
                                title: "Mở đầu",
                                bodyLines: [line],
                            };
                        }
                    }
                }
                if (currentChapter) {
                    formattedChapters.push({
                        title: currentChapter.title,
                        body: currentChapter.bodyLines.join("\n").trim(),
                    });
                }
            } else if (strategy === "HYBRID_MIXED") {
                let currentChapter = null;
                for (let i = 0; i < lines.length; i++) {
                    const line = lines[i];
                    const trimmed = line.trim();

                    if (trimmed === "") {
                        if (currentChapter) currentChapter.bodyLines.push(line);
                        continue;
                    }

                    const isStrictTitle = nametester2.test(line);

                    if (isStrictTitle) {
                        if (currentChapter) {
                            formattedChapters.push({
                                title: currentChapter.title,
                                body: currentChapter.bodyLines
                                    .join("\n")
                                    .trim(),
                            });
                        }
                        currentChapter = { title: trimmed, bodyLines: [] };
                    } else {
                        if (currentChapter) {
                            currentChapter.bodyLines.push(line);
                        } else {
                            currentChapter = {
                                title: "Mở đầu",
                                bodyLines: [line],
                            };
                        }
                    }
                }
                if (currentChapter) {
                    formattedChapters.push({
                        title: currentChapter.title,
                        body: currentChapter.bodyLines.join("\n").trim(),
                    });
                }
            } else {
                let currentChapter = null;
                let temporaryChapters = [];

                for (let i = 0; i < lines.length; i++) {
                    const line = lines[i];
                    const trimmed = line.trim();

                    if (trimmed === "") {
                        if (currentChapter) currentChapter.bodyLines.push(line);
                        continue;
                    }

                    const isStrictTitle = nametester2.test(line);

                    if (isStrictTitle) {
                        if (currentChapter) {
                            temporaryChapters.push({
                                title: currentChapter.title,
                                bodyLines: currentChapter.bodyLines,
                            });
                        }
                        currentChapter = { title: trimmed, bodyLines: [] };
                    } else {
                        if (currentChapter) {
                            currentChapter.bodyLines.push(line);
                        } else {
                            currentChapter = {
                                title: "Mở đầu",
                                bodyLines: [line],
                            };
                        }
                    }
                }
                if (currentChapter) {
                    temporaryChapters.push({
                        title: currentChapter.title,
                        bodyLines: currentChapter.bodyLines,
                    });
                }

                temporaryChapters.forEach((chap) => {
                    let subLines = chap.bodyLines;
                    let hasInternalTitle = false;

                    for (let j = 0; j < subLines.length; j++) {
                        if (nametester2.test(subLines[j].trim())) {
                            hasInternalTitle = true;
                            break;
                        }
                    }

                    if (hasInternalTitle) {
                        let cleanedSubText = subLines
                            .map((l) => l.trim())
                            .join("\n");
                        let subLinesCleaned = cleanedSubText.split("\n");

                        let subChapter = null;
                        let isFirstSub = true;

                        for (let j = 0; j < subLinesCleaned.length; j++) {
                            const sLine = subLinesCleaned[j];
                            if (sLine === "") {
                                if (subChapter) subChapter.bodyLines.push("");
                                continue;
                            }

                            if (nametester2.test(sLine)) {
                                if (subChapter) {
                                    formattedChapters.push({
                                        title: subChapter.title,
                                        body: subChapter.bodyLines
                                            .join("\n")
                                            .trim(),
                                    });
                                }
                                subChapter = {
                                    title: sLine,
                                    bodyLines: [],
                                };
                                isFirstSub = false;
                            } else {
                                if (subChapter) {
                                    subChapter.bodyLines.push(sLine);
                                } else if (isFirstSub) {
                                    subChapter = {
                                        title: chap.title,
                                        bodyLines: [sLine],
                                    };
                                    isFirstSub = false;
                                }
                            }
                        }
                        if (subChapter) {
                            formattedChapters.push({
                                title: subChapter.title,
                                body: subChapter.bodyLines.join("\n").trim(),
                            });
                        }
                    } else {
                        formattedChapters.push({
                            title: chap.title,
                            body: chap.bodyLines.join("\n").trim(),
                        });
                    }
                });
            }
        }

        const validChapters = formattedChapters.filter(
            (chap) => chap.body.length > 5 || chap.title.length > 0,
        );

        let simulatedList = "<list>";
        validChapters.forEach((chap) => {
            simulatedList += `${chap.title}⟨${chap.body}⟩\n`;
        });
        simulatedList += "</list>";

        text = simulatedList;
    }

    const titleMatch = text.match(/<>\s*([\s\S]*?)\s*<\/>/);
    if (titleMatch) {
        storyTitle = titleMatch[1].trim() || storyTitle;
        text = text.replace(titleMatch[0], "");
    }

    const descMatch = text.match(/<info>\s*([\s\S]*?)\s*<\/info>/);
    if (descMatch) {
        const cleaned = descMatch[1].trim();
        if (cleaned.length > 0) {
            description = cleaned;
        }
        text = text.replace(descMatch[0], "");
    }

    const listMatch = text.match(/\[\s*([\s\S]*?)\s*\]/);
    if (listMatch) {
        characters = listMatch[1]
            .split("\n")
            .map((l) => l.trim())
            .filter(Boolean);
        text = text.replace(listMatch[0], "");
    }

    const listRegex = /<list>([\s\S]*?)<\/list>/g;
    let listChap;
    while ((listChap = listRegex.exec(text)) !== null) {
        const listContent = listChap[1];

        const delimiters = [
            { open: "\\{", close: "\\}" },
            { open: "⟨", close: "⟩" },
            { open: "⟦", close: "⟧" },
            { open: "⟪", close: "⟫" },
            { open: "⟬", close: "⟭" },
            { open: "⌈", close: "⌋" },
            { open: "⌊", close: "⌉" },
            { open: "⌜", close: "⌟" },
            { open: "⌞", close: "⌝" },
        ];

        const openChars = delimiters
            .map((d) => d.open.replace("\\", ""))
            .join("");
        const allOpenPatterns = delimiters.map((d) => d.open).join("|");
        const dynamicRegex = new RegExp(
            `([^\\n${openChars}]+)(?:${allOpenPatterns})([\\s\\S]*?)(?:\\}|⟩|⟧|⟫|⟭|⌋|⌉|⌟|⌝)`,
            "g",
        );

        let match;
        while ((match = dynamicRegex.exec(listContent)) !== null) {
            let bodyContent = match[2].trim();
            if (bodyContent.startsWith("•")) {
                bodyContent = bodyContent.replace(/^•\s*/, "");
            }
            if (bodyContent.endsWith("•")) {
                bodyContent = bodyContent.replace(/\s*•$/, "");
            }
            chapters.push({
                title: match[1].trim(),
                body: bodyContent.trim(),
            });
        }
    }

    return { title: storyTitle, description, characters, chapters };
}

function buildMDTText(story) {
    let output = "";
    output += "<>" + story.title + "</>\n";
    output += "===========\n";
    output += "<info>\n" + cleanBlankLines(story.description) + "\n</info>\n";
    output += "===========\n";
    output += "[\n" + (story.characters || []).join("\n") + "\n]\n";
    output += "===========\n";
    output += "<list>\n";

    (story.chapters || []).forEach((ch) => {
        output += ch.title + "{\n" + cleanBlankLines(ch.body) + "\n}\n";
    });

    output += "</list>";
    return output;
}

function updateMDTTextPreservingLayout(sourceText, originalStory, updatedStory) {
    const hasCRLF = sourceText.includes("\r\n");
    const withoutCRLF = sourceText.replace(/\r\n/g, "");
    if (
        withoutCRLF.includes("\r") ||
        (hasCRLF && withoutCRLF.includes("\n"))
    ) {
        throw new Error("Cannot safely edit a file with mixed line endings.");
    }

    let text = sourceText.replace(/\r\n/g, "\n");
    const patches = [];
    const addPatch = (start, end, value) =>
        patches.push({ start, end, value });

    function patchField(
        regex,
        openingTag,
        oldValue,
        newValue,
        label,
        replacementValue = newValue,
    ) {
        if (oldValue === newValue) return;
        const match = regex.exec(text);
        if (!match) {
            throw new Error(
                `Cannot update ${label} without changing the source format.`,
            );
        }
        const rawValue = match[1];
        const start = match.index + match[0].indexOf(openingTag) + openingTag.length;
        const leadingLength = (rawValue.match(/^\s*/) || [""])[0].length;
        let trailingStart = rawValue.length;
        while (
            trailingStart > leadingLength &&
            /\s/.test(rawValue[trailingStart - 1])
        ) {
            trailingStart--;
        }
        const leading = rawValue.slice(0, leadingLength);
        const trailing = rawValue.slice(trailingStart);
        addPatch(
            start,
            start + rawValue.length,
            leading + replacementValue + trailing,
        );
    }

    if (
        /[\r\n]/.test(updatedStory.title) ||
        updatedStory.title.includes("</>")
    ) {
        throw new Error("The story title contains unsupported characters.");
    }
    if (updatedStory.description.includes("</info>")) {
        throw new Error("The description contains an unsupported closing tag.");
    }
    if ((updatedStory.characters || []).some((character) => character.includes("]"))) {
        throw new Error("A character name contains an unsupported bracket.");
    }

    patchField(
        /<>([\s\S]*?)<\/>/,
        "<>",
        originalStory.title,
        updatedStory.title,
        "title",
    );
    patchField(
        /<info>([\s\S]*?)<\/info>/,
        "<info>",
        originalStory.description,
        updatedStory.description,
        "description",
    );
    patchField(
        /\[([\s\S]*?)\]/,
        "[",
        JSON.stringify(originalStory.characters || []),
        JSON.stringify(updatedStory.characters || []),
        "characters",
        (updatedStory.characters || []).join("\n"),
    );

    const oldChapters = originalStory.chapters || [];
    const newChapters = updatedStory.chapters || [];
    const chapterOpeners = "{⟨⟦⟪⟬⌈⌊⌜⌞";
    const chapterClosers = "}⟩⟧⟫⟭⌋⌉⌟⌝";
    const listRegex = /<list>([\s\S]*?)<\/list>/g;

    if (text.includes("<list>")) {
        const sourceChapters = [];
        let lastListClose = -1;
        let listMatch;
        const chapterRegex = new RegExp(
            `([^\\n${chapterOpeners}]+)([${chapterOpeners}])([\\s\\S]*?)([${chapterClosers}])`,
            "g",
        );

        while ((listMatch = listRegex.exec(text)) !== null) {
            const listContent = listMatch[1];
            const contentStart = listMatch.index + listMatch[0].indexOf(listContent);
            lastListClose =
                listMatch.index + listMatch[0].lastIndexOf("</list>");
            chapterRegex.lastIndex = 0;
            let chapterMatch;
            while ((chapterMatch = chapterRegex.exec(listContent)) !== null) {
                sourceChapters.push({
                    title: chapterMatch[1],
                    opener: chapterMatch[2],
                    body: chapterMatch[3],
                    closer: chapterMatch[4],
                    start: contentStart + chapterMatch.index,
                });
            }
        }

        if (sourceChapters.length !== oldChapters.length) {
            throw new Error("The linked chapters could not be matched safely.");
        }
        if (
            newChapters.length < oldChapters.length ||
            newChapters.length > oldChapters.length + 1
        ) {
            throw new Error("The chapter changes cannot preserve this file's format.");
        }

        sourceChapters.forEach((sourceChapter, index) => {
            const oldChapter = oldChapters[index];
            const newChapter = newChapters[index];
            const parsedTitle = sourceChapter.title.trim();
            let parsedBody = sourceChapter.body.trim();
            if (parsedBody.startsWith("•")) {
                parsedBody = parsedBody.replace(/^•\s*/, "");
            }
            if (parsedBody.endsWith("•")) {
                parsedBody = parsedBody.replace(/\s*•$/, "");
            }
            if (
                parsedTitle !== oldChapter.title ||
                parsedBody.trim() !== oldChapter.body
            ) {
                throw new Error("A linked chapter could not be matched safely.");
            }

            const titleStart = sourceChapter.start;
            const titleLeading = sourceChapter.title.match(/^\s*/)[0];
            const titleTrailing = sourceChapter.title.match(/\s*$/)[0];
            const titleValueStart = titleStart + titleLeading.length;
            if (newChapter.title !== oldChapter.title) {
                if (
                    /[\r\n]/.test(newChapter.title) ||
                    Array.from(newChapter.title).some((character) =>
                        chapterOpeners.includes(character),
                    )
                ) {
                    throw new Error("A chapter title contains an unsupported delimiter.");
                }
                addPatch(
                    titleValueStart,
                    titleStart +
                        sourceChapter.title.length -
                        titleTrailing.length,
                    newChapter.title,
                );
            }

            if (newChapter.body !== oldChapter.body) {
                const rawBody = sourceChapter.body;
                let bodyStart = 0;
                let bodyEnd = rawBody.length;
                while (bodyStart < bodyEnd && /\s/.test(rawBody[bodyStart])) {
                    bodyStart++;
                }
                while (bodyEnd > bodyStart && /\s/.test(rawBody[bodyEnd - 1])) {
                    bodyEnd--;
                }
                if (rawBody.slice(bodyStart, bodyEnd).startsWith("•")) {
                    bodyStart++;
                    while (bodyStart < bodyEnd && /\s/.test(rawBody[bodyStart])) {
                        bodyStart++;
                    }
                }
                if (rawBody.slice(bodyStart, bodyEnd).endsWith("•")) {
                    bodyEnd--;
                    while (bodyEnd > bodyStart && /\s/.test(rawBody[bodyEnd - 1])) {
                        bodyEnd--;
                    }
                }
                if (
                    Array.from(newChapter.body).some((character) =>
                        chapterClosers.includes(character),
                    )
                ) {
                    throw new Error("Chapter text contains its closing delimiter.");
                }
                addPatch(
                    sourceChapter.start +
                        sourceChapter.title.length +
                        1 +
                        bodyStart,
                    sourceChapter.start +
                        sourceChapter.title.length +
                        1 +
                        bodyEnd,
                    newChapter.body,
                );
            }
        });

        if (newChapters.length === oldChapters.length + 1) {
            const lastChapter = sourceChapters[sourceChapters.length - 1];
            const opener = lastChapter ? lastChapter.opener : "{";
            const closer = lastChapter ? lastChapter.closer : "}";
            const chapter = newChapters[newChapters.length - 1];
            if (
                /[\r\n]/.test(chapter.title) ||
                Array.from(chapter.title).some((character) =>
                    chapterOpeners.includes(character),
                ) ||
                Array.from(chapter.body).some((character) =>
                    chapterClosers.includes(character),
                )
            ) {
                throw new Error("The new chapter contains an unsupported delimiter.");
            }
            addPatch(
                lastListClose,
                lastListClose,
                `\n${chapter.title}${opener}\n${chapter.body}\n${closer}\n`,
            );
        }
    } else {
        if (newChapters.length !== oldChapters.length) {
            throw new Error("Cannot add chapters without changing this TXT format.");
        }

        const lines = text.split("\n");
        const lineStarts = [];
        let offset = 0;
        lines.forEach((line) => {
            lineStarts.push(offset);
            offset += line.length + 1;
        });
        let searchFrom = 0;
        oldChapters.forEach((oldChapter, index) => {
            const newChapter = newChapters[index];
            const bodyIndex = oldChapter.body
                ? text.indexOf(oldChapter.body, searchFrom)
                : -1;
            const titleSearchLimit =
                bodyIndex >= 0 ? bodyIndex : text.length;
            let lineIndex = -1;
            for (let i = 0; i < lines.length; i++) {
                if (
                    lineStarts[i] >= searchFrom &&
                    lineStarts[i] < titleSearchLimit &&
                    lines[i].trim() === oldChapter.title
                ) {
                    lineIndex = i;
                }
            }
            const line = lineIndex >= 0 ? lines[lineIndex] : "";
            const lineStart = lineIndex >= 0 ? lineStarts[lineIndex] : -1;
            const titleStart =
                lineIndex >= 0
                    ? lineStart + line.indexOf(oldChapter.title)
                    : -1;
            if (newChapter.title !== oldChapter.title) {
                if (lineIndex < 0 || titleStart < lineStart) {
                    throw new Error("A TXT chapter title could not be matched safely.");
                }
                addPatch(
                    titleStart,
                    titleStart + oldChapter.title.length,
                    newChapter.title,
                );
            }

            if (newChapter.body !== oldChapter.body && oldChapter.body) {
                if (bodyIndex < 0 || (lineIndex >= 0 && bodyIndex < lineStart + line.length)) {
                    throw new Error("A TXT chapter body could not be matched safely.");
                }
                addPatch(
                    bodyIndex,
                    bodyIndex + oldChapter.body.length,
                    newChapter.body,
                );
            } else if (newChapter.body !== oldChapter.body) {
                throw new Error("An empty TXT chapter cannot be edited safely.");
            } else if (
                bodyIndex >= 0 &&
                lineIndex >= 0 &&
                bodyIndex < lineStart + line.length
            ) {
                throw new Error("A TXT chapter body could not be matched safely.");
            }

            if (bodyIndex >= 0) {
                searchFrom = bodyIndex + oldChapter.body.length;
            } else if (lineIndex >= 0) {
                searchFrom = lineStart + line.length + 1;
            }
        });
    }

    patches.sort((a, b) => b.start - a.start);
    for (const patch of patches) {
        text =
            text.slice(0, patch.start) +
            patch.value +
            text.slice(patch.end);
    }
    return hasCRLF ? text.replace(/\n/g, "\r\n") : text;
}

function cleanBlankLines(str) {
    return String(str || "")
        .split(/\r?\n/)
        .filter((line) => line.trim() !== "")
        .join("\n");
}

function renumberChapters(chapters) {
    chapters.forEach((ch, i) => {
        ch.title = ch.title.replace(/^\d+\.\s*/, "");
        ch.title = i + 1 + "." + ch.title;
    });
    return chapters;
}
