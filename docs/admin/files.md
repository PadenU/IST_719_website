# Admin File Manager

<div id="admin-file-manager"></div>

<script>
  document.addEventListener('DOMContentLoaded', async function () {
    var admin = await Auth.requireAdmin();
    if (!admin) return;

    FileManager.renderAdminManager('admin-file-manager');
  });
</script>
