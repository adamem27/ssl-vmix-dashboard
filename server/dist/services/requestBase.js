export function requestBase(req) {
    const asked = req.query?.base;
    for (const x of [typeof asked === 'string' ? asked.trim() : '', `${req.protocol}://${req.headers.host}`]) {
        // written into the file as it is: only a web address, without anything that could break the file
        if (/^https?:\/\/[^\s"'\\<>$\u0000-\u001f]+$/i.test(x) && URL.canParse(x))
            return x.replace(/\/+$/, '');
    }
    return 'http://localhost:4310';
}
