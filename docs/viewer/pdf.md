# PDF Viewer

<div id="pdf-viewer" style="display:flex;flex-direction:column;align-items:center">
  <div id="pdf-controls" style="margin-bottom:1rem">
    <button id="pdf-prev" class="md-button">Previous</button>
    <span id="pdf-page-info" style="margin:0 1rem">Page <span id="pdf-current">1</span> / <span id="pdf-total">?</span></span>
    <button id="pdf-next" class="md-button">Next</button>
    <span style="margin-left:1rem">Zoom:</span>
    <button id="pdf-zoom-out" class="md-button">-</button>
    <span id="pdf-zoom-level" style="margin:0 0.5rem">100%</span>
    <button id="pdf-zoom-in" class="md-button">+</button>
  </div>
  <canvas id="pdf-canvas" style="max-width:100%;box-shadow:0 2px 8px rgba(0,0,0,0.15)"></canvas>
  <div id="pdf-loading" class="spinner" style="margin:2rem"></div>
</div>
<p><a href="/files/">Back to Files</a></p>

<script>
  document.addEventListener('DOMContentLoaded', async function () {
    var params = new URLSearchParams(window.location.search);
    var filePath = params.get('file');
    var fileName = params.get('name') || 'Document';

    if (!filePath) {
      document.getElementById('pdf-viewer').innerHTML = '<p>No file specified.</p>';
      return;
    }

    document.querySelector('h1').textContent = fileName;

    try {
      var signedUrl = await FileManager.getSignedUrl(filePath);

      // Set worker path
      pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

      var pdf = await pdfjsLib.getDocument(signedUrl).promise;
      var currentPage = 1;
      var scale = 1.5;
      var canvas = document.getElementById('pdf-canvas');
      var ctx = canvas.getContext('2d');
      var loading = document.getElementById('pdf-loading');

      document.getElementById('pdf-total').textContent = pdf.numPages;
      loading.style.display = 'none';

      async function renderPage(num) {
        loading.style.display = 'block';
        var page = await pdf.getPage(num);
        var viewport = page.getViewport({ scale: scale });
        canvas.height = viewport.height;
        canvas.width = viewport.width;
        await page.render({ canvasContext: ctx, viewport: viewport }).promise;
        document.getElementById('pdf-current').textContent = num;
        document.getElementById('pdf-zoom-level').textContent = Math.round(scale * 100) + '%';
        loading.style.display = 'none';
      }

      renderPage(currentPage);

      document.getElementById('pdf-prev').addEventListener('click', function () {
        if (currentPage > 1) renderPage(--currentPage);
      });
      document.getElementById('pdf-next').addEventListener('click', function () {
        if (currentPage < pdf.numPages) renderPage(++currentPage);
      });
      document.getElementById('pdf-zoom-in').addEventListener('click', function () {
        scale = Math.min(scale + 0.25, 4);
        renderPage(currentPage);
      });
      document.getElementById('pdf-zoom-out').addEventListener('click', function () {
        scale = Math.max(scale - 0.25, 0.5);
        renderPage(currentPage);
      });
    } catch (err) {
      document.getElementById('pdf-viewer').innerHTML = '<p class="auth-error" style="display:block">Failed to load PDF: ' + err.message + '</p>';
    }
  });
</script>
