UPDATE documents
SET file_url = NULL,
    verified = false,
    verified_by = NULL,
    verified_at = NULL
WHERE file_url LIKE 'https://docs.example.com/%'
   OR file_url LIKE 'http://docs.example.com/%';
