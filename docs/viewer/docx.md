# DOCX Viewer

<div id="docx-viewer">
  <div id="docx-loading" class="spinner" style="margin:2rem auto"></div>
  <div id="docx-content" class="doc-viewer" style="display:none"></div>
  <p id="docx-error" class="auth-error" style="display:none"></p>
</div>
<p><a href="/files/">Back to Files</a></p>

<script>
  document.addEventListener('DOMContentLoaded', async function () {
    var params = new URLSearchParams(window.location.search);
    var filePath = params.get('file');
    var fileName = params.get('name') || 'Document';

    if (!filePath) {
      document.getElementById('docx-viewer').innerHTML = '<p>No file specified.</p>';
      return;
    }

    document.querySelector('h1').textContent = fileName;

    try {
      var signedUrl = await FileManager.getSignedUrl(filePath);
      var resp = await fetch(signedUrl);
      var arrayBuffer = await resp.arrayBuffer();
      var result = await mammoth.convertToHtml({ arrayBuffer: arrayBuffer });

      document.getElementById('docx-loading').style.display = 'none';
      document.getElementById('docx-content').style.display = 'block';
      document.getElementById('docx-content').innerHTML = result.value;

      if (result.messages.length) {
        console.log('Mammoth messages:', result.messages);
      }
    } catch (err) {
      document.getElementById('docx-loading').style.display = 'none';
      var errEl = document.getElementById('docx-error');
      errEl.style.display = 'block';
      errEl.textContent = 'Failed to load document: ' + err.message;
    }
  });
</script>
