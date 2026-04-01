// search.js — EduNova University navigation search
// Loaded at the BOTTOM of <body> on every page, after api.js

function eduSearchInit() {
    var input = document.getElementById('navSearchInput');
    var btn   = document.getElementById('navSearchBtn');
    if (!input) return;

    // Which page are we on?
    var page = window.location.pathname.split('/').pop() || 'index.html';
    var onCoursesPage = (page === 'courses.html');

    if (onCoursesPage) {
        // Live filter as the user types
        input.addEventListener('input', function () {
            eduFilterCards(this.value);
        });
        input.addEventListener('keydown', function (e) {
            if (e.key === 'Escape') { this.value = ''; eduFilterCards(''); }
        });
    } else {
        // Any other page — redirect to courses.html with query
        function doSearch() {
            var q = input.value.trim();
            if (!q) return;
            window.location.href = 'courses.html?q=' + encodeURIComponent(q);
        }
        input.addEventListener('keydown', function (e) {
            if (e.key === 'Enter') doSearch();
        });
        if (btn) btn.addEventListener('click', doSearch);
    }

    // If we just landed on courses.html with ?q=, pre-fill and filter
    if (onCoursesPage) {
        var q = new URLSearchParams(window.location.search).get('q') || '';
        if (q) {
            input.value = q;
            // Cards may not be loaded yet — eduFilterCards will be called
            // again by courses.html via window.EduSearch.applyURLQuery()
            // once the API fetch completes. This handles the case where
            // cards ARE already loaded (e.g. back-navigation cache).
            eduFilterCards(q);
        }
    }
}

function eduFilterCards(query) {
    var q = query.toLowerCase().trim();

    // Update URL without reloading
    try {
        var url = new URL(window.location.href);
        if (q) { url.searchParams.set('q', query); }
        else   { url.searchParams.delete('q'); }
        history.replaceState(null, '', url);
    } catch (e) {}

    var groups = [
        { grid: 'bachelorGrid', section: 'bachelorSection' },
        { grid: 'masterGrid',   section: 'masterSection'   },
        { grid: 'otherGrid',    section: 'otherSection'    },
    ];

    var total = 0;
    groups.forEach(function (g) {
        var grid    = document.getElementById(g.grid);
        var section = document.getElementById(g.section);
        if (!grid || !section) return;

        var visible = 0;
        grid.querySelectorAll('.program-card').forEach(function (card) {
            var name = (card.dataset.courseName || '').toLowerCase();
            var desc = card.querySelector('.description') ? card.querySelector('.description').textContent.toLowerCase() : '';
            var match = !q || name.includes(q) || desc.includes(q);
            card.style.display = match ? '' : 'none';
            if (match) visible++;
        });

        total += visible;
        section.style.display = visible > 0 ? 'block' : 'none';
    });

    // No-results banner
    var banner = document.getElementById('searchNoResults');
    if (!banner) {
        banner = document.createElement('div');
        banner.id = 'searchNoResults';
        banner.innerHTML =
            '<i class="fa fa-search" style="font-size:36px;display:block;margin-bottom:12px;color:#ccc;"></i>' +
            '<p style="font-size:17px;margin-bottom:6px;">No courses found for "<strong id="sqd"></strong>"</p>' +
            '<p style="font-size:13px;color:#999;"><a href="courses.html" style="color:rgb(10,10,110);font-weight:600;">Clear search</a></p>';
        banner.style.cssText = 'text-align:center;padding:60px 20px;color:#666;display:none;';
        var sec = document.getElementById('all-programs-section');
        if (sec) sec.appendChild(banner);
    }
    var sqd = document.getElementById('sqd');
    if (sqd) sqd.textContent = query;
    banner.style.display = (q && total === 0) ? 'block' : 'none';
}

// Public hook — courses.html calls this after its API fetch finishes
window.EduSearch = {
    applyURLQuery: function () {
        var q = new URLSearchParams(window.location.search).get('q') || '';
        var input = document.getElementById('navSearchInput');
        if (input && q) input.value = q;
        if (q) {
            eduFilterCards(q);
            // Scroll to the first visible matching card
            setTimeout(function () {
                var allCards = document.querySelectorAll('.program-card');
                var firstCard = null;
                for (var i = 0; i < allCards.length; i++) {
                    if (allCards[i].style.display !== 'none') {
                        firstCard = allCards[i];
                        break;
                    }
                }
                if (firstCard) {
                    firstCard.scrollIntoView({ behavior: 'smooth', block: 'center' });
                }
            }, 80);
        }
    },
    filterCards: eduFilterCards
};

// Run immediately — this script is at the bottom of <body>
// so the DOM (including the nav search input) is already available.
eduSearchInit();